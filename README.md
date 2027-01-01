# MyMultiRAG

A self-hosted, multi-agent RAG chat in the style of Gemini *Gems*. You create named **agents**
(e.g. *House*, *Car*, *Portfolio*). Each agent has its own system prompt and its own set of source
documents. In the chat you pick an agent and a model, then ask questions in English or Hebrew.
Answers come from that agent's documents, with numbered citations that link to the source files. There
is also an **open chat**: a plain conversation with any offered model, without documents.

Runs on one server with Docker Compose: MongoDB, a Node/Express + LangChain backend and an Angular
frontend behind nginx, published through an existing Caddy reverse proxy at
`https://rag.erezserver.uk`.

## Features

- **Agents**: name, description and system prompt (Hebrew or English). Each user has their own
  agents; nobody else can see or use them.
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
- **Open chat**: choose *Open chat* instead of an agent to talk to the model directly.
  - Attach images (PNG/JPG/WEBP/GIF) and PDFs, if the model accepts them.
  - Turn on the provider's **web search**; the pages used are listed as links under the answer.
- **Models**: OpenAI (or any OpenAI-compatible gateway), Anthropic and Google Gemini. A provider
  shows up only when its key is set. There is no model list to maintain:
  - The offered models are fetched live, at startup and once a day. Only models that support tool
    calling are offered.
  - The *Models* page lists prices, limits and capabilities, with a *Refresh now* button.
  - You can switch models per conversation and search them by name.
- **Reasoning level**: where a model offers levels (for example *Low* to *Max*), choose one in the chat
  header. *Default* leaves it to the model.
- **Chat UI**:
  - Answers stream token by token, with a tool status line ("Searching documents…").
  - Source chips and `[n]` citation links; *Stop* in the middle of an answer; *Retry* after an error.
  - Conversation history grouped by date, filter by agent, full-text search (Hebrew and English), rename and delete.
  - Right-to-left layout for Hebrew everywhere (`dir="auto"`); light and dark themes.
- **Access control**: Google sign-in. Only the emails in `ALLOWED_EMAILS` get in, and each user
  sees only their own agents, documents and conversations.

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
    be -- "HTTPS (tool support, prices)" --> catalog["models.dev<br/>public model catalog"]
    be -- "HTTPS (Drive import)" --> gdrive["Google Drive API"]
    browser -. "sign-in + Picker" .-> google["Google Identity / Picker"]
```

- The browser only ever talks to `rag.erezserver.uk`. nginx serves the app and forwards `/api/` to
  the backend, so there is no CORS and no backend URL in the bundle.
- Only `rag-frontend` joins the `proxy` network. MongoDB and the backend publish no ports. The
  frontend also binds `127.0.0.1:5240` for local debugging.
- The backend asks each provider which models exist and joins the answer with the public catalog at
  <https://models.dev>. That request carries no key and no user data. The last good list is stored in
  MongoDB, so an outage there does not affect the chat.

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

> **If `docker-compose build` fails** with `…/.docker/buildx/instances: permission denied`, `~/.docker` belongs
> to root. Run `sudo chown -R "$USER": ~/.docker` once, or use the prefix `DOCKER_CONFIG=/tmp/rag-docker-config`
> (create it with `mkdir -p`) as in the commands below. On this server it is fixed; the prefix is optional.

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
| `LEGACY_AGENTS_OWNER` | Optional. Only for upgrades: the account that gets agents created before agents were per-user. Empty = the first `ALLOWED_EMAILS` entry. |
| `GOOGLE_PICKER_API_KEY`, `GOOGLE_APP_ID` | From steps (a)5 and (a)6. Leave either empty to hide Google Drive import. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY` | Optional. A provider is shown when its key is set. Its models are fetched automatically, at startup and once a day (`GOOGLE_API_KEY` is the Gemini key). |
| `DEFAULT_MODEL` | Optional. The preselected model, if it is offered. |
| `MODELS_EXCLUDE` | Optional. Model id patterns to hide, e.g. `*-healthcare,gpt-4o*`. |

These have working defaults; change them only when you need to:

| Variable | Default | Meaning |
|---|---|---|
| `MODELS_INCLUDE` | empty | `provider:id` entries to offer although the catalog does not know them, e.g. models of a gateway. |
| `MODELS_REFRESH_HOURS` | `24` | How often the model list is refreshed. |
| `MODELS_FETCH_TIMEOUT_MS` | `20000` | Timeout of each request for the model list. |
| `MODEL_CATALOG_URL` | `https://models.dev/api.json` | Public catalog with tool support and prices. |
| `OPENAI_USE_RESPONSES_API` | `auto` | `auto` = on, except with `OPENAI_BASE_URL`. `true` / `false` force it. |
| `LLM_MAX_OUTPUT_TOKENS_REASONING` | `32000` | Output cap when a reasoning level is chosen (reasoning counts as output). |
| `CHAT_ATTACHMENT_MAX_MB` | `10` | Size limit per attachment in an open chat. |
| `CHAT_ATTACHMENTS_MAX_FILES` | `5` | Attachments per message. |
| `CHAT_ATTACHMENTS_HISTORY_MAX_MB` | `20` | Earlier attachments sent to the model again with each question. Lower it to save tokens. |
| `WEB_SEARCH_MAX_USES` | `5` | Web searches per answer (Anthropic only). |

`OPENAI_MODELS`, `ANTHROPIC_MODELS` and `GEMINI_MODELS` from older versions are ignored; delete them.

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
3. Open *Chat*, choose the agent and a model, and ask a question. For a chat without documents,
   choose *Open chat*.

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
- the files in `backend/data/uploads/`: the documents of each agent in `<agentId>/`, and the
  attachments of open chats in `chat-<conversationId>/`. Neither can be rebuilt from the database.

`backend/data/models/` is only a download cache. Take a consistent database dump with `mongodump`
(see [db/README.md](db/README.md)) rather than copying `db/data` while MongoDB is running.

```bash
docker exec rag-mongo sh -c 'mongodump --quiet -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db rag --archive --gzip' > rag-$(date +%F).archive.gz
tar czf rag-uploads-$(date +%F).tgz -C backend/data uploads
```

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| "The … request was rejected; try another model or reasoning level" | The provider answered 400. The exact reason is in `docker-compose logs rag-backend`. For an OpenAI-compatible gateway check `OPENAI_USE_RESPONSES_API` (backend README). |
| A model or provider is not listed | Look at the *Models* page (`/models`) and click *Refresh now*. A provider appears only when its API key is set. A model appears only when the provider lists it for your key **and** the public catalog knows it as a tool-calling chat model; `MODELS_EXCLUDE` hides models and `MODELS_INCLUDE=provider:id` forces one in. Look for `[models]` lines in `docker-compose logs rag-backend`: a failed refresh keeps the previous list. After editing `.env`, run `docker-compose up -d`. |
| "No model is available" | No provider key is set, or the first refresh failed. Check the keys in `backend/.env` and the `[models]` lines in the log, then click *Refresh now* on the *Models* page. The backend retries by itself after 15 minutes. |
| A listed model always fails | Providers keep listing models they no longer serve to every account (seen with `gemini-2.5-*`: "no longer available to new users" in the log). Hide them with `MODELS_EXCLUDE`. |
| An attachment is rejected | Only images and PDFs, up to `CHAT_ATTACHMENT_MAX_MB` each and `CHAT_ATTACHMENTS_MAX_FILES` per message. The model must accept the type (*Accepts* on the *Models* page). Damaged and password-protected PDFs are refused. |
| No *attach* or *web search* button | Both exist only in *Open chat*, and only for a model that supports them. OpenAI models have web search only through the Responses API, so not with `OPENAI_BASE_URL` unless `OPENAI_USE_RESPONSES_API=true`. |
| Web search is on, but there are no links | The model decides whether to search, and some models answer without naming a page. Ask for sources, or try another model. |
| Agents are missing after an upgrade | Agents are private to one account. Those created before that went to `LEGACY_AGENTS_OWNER` (default: the first `ALLOWED_EMAILS` entry); sign in with that account. |
| `docker run` fails with `failed to unshare remaining namespaces: No space left on device` | The host is out of PID namespaces, not of disk space. **Do not rebuild the stack in this state:** the running container would stop and the new one might not start. A container that restarts all the time is a likely cause; `docker ps` shows it. |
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

- No credit balance or spending is shown: the providers do not expose it to normal API keys. Check
  their own consoles.
- Prices come from the public catalog and are for information only. Web searches and tiered prices are not included.
- Attachments and web search work only in open chat, not in agent chats.
- Attachments are sent to the provider again with each question (up to
  `CHAT_ATTACHMENTS_HISTORY_MAX_MB`), and every time they cost input tokens.
- Agents cannot be shared between users. API keys are server-wide: all users spend from the same keys.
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
Plans/               one folder per plan: specification, phases, reports, open issues
AI_Context.md        conventions for AI coding sessions
```
