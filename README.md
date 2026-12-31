# MyMultiRAG

A self-hosted, multi-agent RAG chat in the style of Gemini *Gems*. You create named **agents**
(e.g. *House*, *Car*, *Portfolio*). Each agent has its own system prompt and its own set of source
documents. In the chat you pick an agent and a model, then ask questions in English or Hebrew.
Answers come from that agent's documents, with numbered citations that link to the source files.

Runs on one server with Docker Compose: MongoDB, a Node/Express + LangChain backend and an Angular
frontend behind nginx, published through an existing Caddy reverse proxy at
`https://rag.erezserver.uk`.

## Features

- **Agents**: name, description and system prompt (Hebrew or English); every allowed user shares them.
- **Documents**: PDF (text and scanned), DOCX, XLSX/XLS/CSV, TXT/MD and images (PNG/JPG/WEBP/GIF).
  Add them by upload (drag and drop, several at once) or by import from **Google Drive**
  (Picker, `drive.file` scope). Docs, Sheets and Slides are exported to DOCX, XLSX and PDF.
- **Ingestion** runs in a background queue and survives restarts:
  1. Extract the text per page or sheet.
  2. Transcribe scanned pages and images with a vision LLM, falling back to Tesseract (`heb+eng`)
     when no provider key is set.
  3. Chunk and embed **locally** (`multilingual-e5-small`; no embedding API, no vector DB).
- **Agentic retrieval**: the model calls read-only tools (`search_documents`, `list_documents`,
  `read_document`). Search is hybrid: vector + keyword, fused with RRF. Small agents get their full
  text inlined in the prompt.
- **Models**: OpenAI (or any OpenAI-compatible gateway), Anthropic and Google Gemini. A provider
  shows up only when its key is set. You can switch models per conversation.
- **Chat UI**:
  - Answers stream token by token, with a tool status line ("Searching documents…").
  - Source chips and `[n]` citation links; *Stop* in the middle of an answer; *Retry* after an error.
  - Conversation history grouped by date, full-text search (Hebrew and English), rename and delete.
  - Right-to-left layout for Hebrew everywhere (`dir="auto"`); light and dark themes.
- **Access control**: Google sign-in. Only the emails in `ALLOWED_EMAILS` get in, and each user
  sees only their own conversations.

## Architecture

```mermaid
flowchart LR
    browser([Browser]) -- "HTTPS rag.erezserver.uk" --> caddy

    subgraph proxy["network: proxy (external)"]
        caddy["caddy<br/>(existing container)"]
    end

    subgraph both["networks: proxy + rag_internal"]
        fe["rag-frontend<br/>nginx: Angular app<br/>+ /api/* proxy"]
    end

    subgraph internal["network: rag_internal"]
        be["rag-backend<br/>Express + LangChain<br/>ingestion queue, local embeddings"]
        db[("rag-mongo<br/>MongoDB 8")]
    end

    caddy -- ":80" --> fe
    fe -- "/api/* :3000" --> be
    be --> db
    be -. "./backend/data/uploads<br/>./backend/data/models" .- disk[(host disk)]
    db -. "./db/data" .- disk
    be -- "HTTPS" --> llm["OpenAI · Anthropic · Gemini APIs"]
    be -- "HTTPS (Drive import)" --> gdrive["Google Drive API"]
    browser -. "sign-in + Picker" .-> google["Google Identity / Picker"]
```

- The browser only ever talks to `rag.erezserver.uk`. nginx serves the app and forwards `/api/` to
  the backend, so there is no CORS and no backend URL in the bundle.
- Only `rag-frontend` joins the `proxy` network. MongoDB and the backend publish no ports. The
  frontend also binds `127.0.0.1:5240` for local debugging.

More detail: [backend/README.md](backend/README.md), [frontend/README.md](frontend/README.md),
[db/README.md](db/README.md).

## Prerequisites

- Linux host with Docker and Compose (this server uses the standalone `docker-compose` binary).
- An existing **Caddy** container named `caddy` on an external docker network named `proxy`.
- A Google Cloud project (free) for sign-in and Drive import.
- At least one LLM API key: OpenAI (or compatible), Anthropic or Google Gemini.
- About 2 GB of disk for images and the embedding model, plus your documents. The backend image is
  about 800 MB.
- Host Node.js is **not** needed: every Node tool runs in a container (`./scripts/node.sh`).

> **This server only:** `~/.docker` is root-owned, so `docker-compose build` fails with
> `…/.docker/buildx/instances: permission denied`. Either run `sudo chown -R erez:erez ~/.docker` once,
> or prefix build commands with `DOCKER_CONFIG=/tmp/rag-docker-config` (create it with `mkdir -p`).

## Setup

### (a) Google Cloud

1. Open <https://console.cloud.google.com/> and **create a project**, e.g. `MyMultiRAG`.
2. *APIs & Services → Library*: enable the **Google Drive API** and the **Google Picker API**.
3. *APIs & Services → OAuth consent screen* (in newer consoles: *Google Auth Platform → Branding /
   Audience*):
   - User type **External**; publishing status **Testing**.
   - App name and support email as you like.
   - Under **Test users**, add every Google account that will use the app.
   - No scopes need to be added here. Sign-in uses an ID token only, and the Drive scope
     `drive.file` is requested in a popup the first time you import.
4. *Credentials → Create credentials → OAuth client ID*:
   - Type **Web application**.
   - **Authorized JavaScript origins**: `https://rag.erezserver.uk` and, for local use through an SSH
     tunnel, `http://localhost:5240`.
   - No redirect URIs are needed.
   - Copy the **client ID** (`…apps.googleusercontent.com`). This is `GOOGLE_CLIENT_ID`.
5. *Credentials → Create credentials → API key*:
   - Edit it: **API restrictions** → restrict to **Google Picker API**.
   - **Application restrictions** → *Websites* → `https://rag.erezserver.uk/*` (and
     `http://localhost:5240/*` if you use the tunnel).
   - This is `GOOGLE_PICKER_API_KEY`.
6. Note the **project number** (*Dashboard* or *IAM & Admin → Settings*; it is all digits, not the
   project ID). This is `GOOGLE_APP_ID`.

### (b) Configuration

```bash
cp backend/.env.example backend/.env
chmod 600 backend/.env
```

Fill in at least the following. Every variable is described in `backend/.env.example` and in the
[backend README](backend/README.md#environment-variables).

| Variable | What to put |
|---|---|
| `MONGO_INITDB_ROOT_PASSWORD` | A long random password (`openssl rand -hex 24`). It is used when MongoDB first creates its data dir, so changing it later needs a manual user update. |
| `SESSION_SECRET` | ≥ 32 random characters (`openssl rand -hex 32`). |
| `GOOGLE_CLIENT_ID` | From step (a)4. |
| `ALLOWED_EMAILS` | Comma-separated Google accounts allowed to sign in. |
| `GOOGLE_PICKER_API_KEY`, `GOOGLE_APP_ID` | From steps (a)5 and (a)6. Leave either empty to hide Google Drive import. |
| `OPENAI_API_KEY` + `OPENAI_MODELS` | Optional. The model list holds ids exactly as the provider expects them, comma-separated. A provider is shown only when **both** its key and its list are set. |
| `ANTHROPIC_API_KEY` (+ `ANTHROPIC_MODELS`) | Optional. The default list is `claude-sonnet-5-5,claude-opus-5-5,claude-haiku-5-5`. |
| `GOOGLE_API_KEY` + `GEMINI_MODELS` | Optional (Gemini). |
| `DEFAULT_MODEL` | Optional. The preselected model; it must be in one of the lists. |

`COOKIE_SECURE` must stay `true` behind HTTPS. Set it to `false` only to sign in over plain
`http://localhost:5240`.

### (c) DNS

Create an **A record** `rag.erezserver.uk` → the server's public IP (the same IP as the other
`*.erezserver.uk` hosts). Check it with `getent hosts rag.erezserver.uk`.

### (d) Start the stack

```bash
cd /RAG
DOCKER_CONFIG=/tmp/rag-docker-config docker-compose up -d --build
docker-compose ps          # rag-mongo, rag-backend, rag-frontend → "Up (healthy)"
curl -s http://127.0.0.1:5240/api/health
# {"status":"ok","mongo":"up","embeddings":"ready"}
```

The first start downloads the embedding model (about 130 MB) into `backend/data/models`. Until that
finishes, `/api/health` shows `"embeddings":"loading"`.

### (e) Caddy

The Caddyfile is root-owned. Run these two commands as a sudoer. `tee -a` **appends**, which keeps
the inode that is bind-mounted into the Caddy container; do not edit the file with an editor that
replaces it.

```bash
printf '\nrag.erezserver.uk {\n    reverse_proxy rag-frontend:80\n}\n' | sudo tee -a /caddy/Caddyfile
docker exec caddy caddy reload --config /etc/caddy/Caddyfile
```

Then verify:

```bash
docker exec caddy caddy validate --config /etc/caddy/Caddyfile
curl -sI https://rag.erezserver.uk/api/health      # HTTP/2 200 once DNS + certificate are in place
```

Open `https://rag.erezserver.uk` and sign in with an allowed account. Then:

1. Create an agent and upload documents.
2. Wait for every file to show `ready`.
3. Open *Chat* and ask a question.

## Day-2 operations

| Task | Command |
|---|---|
| Status | `docker-compose ps` |
| Logs (follow) | `docker-compose logs -f rag-backend` (also `rag-frontend`, `rag-mongo`). Logs rotate at 3 × 10 MB per service. |
| Restart | `docker-compose restart rag-backend`. Files that were being ingested are resumed. |
| Update / rebuild | `git pull && DOCKER_CONFIG=/tmp/rag-docker-config docker-compose up -d --build && docker image prune -f --filter label=com.docker.compose.project=rag` |
| Apply a `.env` change | `docker-compose up -d`. Compose recreates the containers whose environment changed. |
| Stop | `docker-compose down`. Data stays in `db/data` and `backend/data`. |

**Backups.** Two things matter:

- the database;
- the original files in `backend/data/uploads/`.

`backend/data/models/` is only a download cache. Take a consistent database dump with `mongodump`
(see [db/README.md](db/README.md)) rather than copying `db/data` while MongoDB is running.

```bash
docker exec rag-mongo sh -c 'mongodump --quiet -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db rag --archive --gzip' > rag-$(date +%F).archive.gz
tar czf rag-uploads-$(date +%F).tgz -C backend/data uploads
```

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| A model or provider is not listed | A provider appears only when its API key **and** its model list are both set. The model drop-down lists exactly what `GET /api/models` returns. Ids must match the provider's ids exactly. After editing `.env`, run `docker-compose up -d`. |
| Answer fails with "The … API key was rejected" | The key is wrong or revoked. The real provider error is in `docker-compose logs rag-backend`; the browser never sees it. |
| File stuck in `processing` | Files are ingested one at a time, so a large scanned PDF (OCR of many pages) can take minutes. Watch `docker-compose logs -f rag-backend` for `[ingest]` lines. A restart resumes unfinished files. Use *Re-index* on the file to retry. |
| File in `error` | Hover the status chip for the reason: corrupt PDF, no text found, and so on. Fix the file and upload it again. |
| 403 "not allowed" on sign-in | The email is not in `ALLOWED_EMAILS` (the comparison is lower-case). Add it and run `docker-compose up -d`. |
| Google says "access blocked / app not verified" | The OAuth consent screen is in *Testing* and the account is not a **test user**. Add it in the Cloud console. |
| Google sign-in button errors (`origin_mismatch`) | The site URL is not an *Authorized JavaScript origin* of the OAuth client. |
| Signed in, but immediately bounced to the login page over `http://` | Secure cookies are ignored over plain HTTP. Use HTTPS, or `COOKIE_SECURE=false` for local testing only. |
| *Google Drive* button missing | `GOOGLE_PICKER_API_KEY` or `GOOGLE_APP_ID` is empty. Both are needed (`/api/config/public` → `driveEnabled`). |
| Drive Picker shows "The API developer key is invalid" | The Picker API key is restricted to other referrers, or the *Google Picker API* is not enabled. |
| First start is slow; health shows `embeddings: loading` | The embedding model (about 130 MB) is downloading into `backend/data/models`. Later starts load it from the cache in about 1 s. |
| Backend restarts in a loop with `Invalid configuration: …` | A required variable is missing or invalid; the message names it. Fix `backend/.env`. |
| `curl https://rag.erezserver.uk` fails | Check DNS (`getent hosts rag.erezserver.uk`), the Caddy entry (`docker exec caddy caddy validate …`) and `docker logs caddy` for the certificate. |

## Limitations

- Legacy `.doc` and `.ppt` files are not supported. Convert them to DOCX or PDF, or import the Google
  Docs/Slides version from Drive.
- Embeddings live in MongoDB and similarity is computed in Node. That is fine for personal scale
  (thousands of chunks per agent), not for millions of chunks.
- Changing `EMBEDDING_MODEL` requires re-indexing every file (see the backend README).

## Repository layout

```
README.md            this file
docker-compose.yml   the three services
backend/             Express + LangChain API, ingestion, RAG engine   → backend/README.md
frontend/            Angular 21 app + nginx config                     → frontend/README.md
db/                  MongoDB data dir (git-ignored) + notes            → db/README.md
scripts/             node.sh (Node tooling in Docker), backend-test.sh, generate-fixtures.sh
Plans/               implementation plans and per-phase reports
AI_Context.md        conventions for AI coding sessions
```
