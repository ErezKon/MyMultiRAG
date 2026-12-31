# Open issues: what was not done, why, and what you need to do

Compiled from the implementation reports in `Plans/` (Phases 0–8). Items reflect the state at the end of Phase 8 (2026-12-20).

## A. Blockers: the app can't go live until these are done

| # | Not done | Why | Your action |
|---|---|---|---|
| 1 | **Google OAuth client** | Needs your Google Cloud account. `GOOGLE_CLIENT_ID` is still empty (Phases 1–8). | Create a *Web application* OAuth client. Set **Authorized JavaScript origins** to `https://rag.erezserver.uk` (add `http://localhost:5240` if you use an SSH tunnel). Leave redirect URIs empty. Put the ID into `GOOGLE_CLIENT_ID`. Set the consent screen to External / Testing and add yourself as a **test user**. Full steps: `README.md`, section "(a) Google Cloud". |
| 2 | **Backend is stopped on purpose** | With an empty `GOOGLE_CLIENT_ID`, the backend fails its config check and restarts in a loop (Phase 8). | After #1: `cd /RAG && DOCKER_CONFIG=/tmp/rag-docker-config docker-compose up -d --build` |
| 3 | **DNS record** | It doesn't exist yet. `rag.erezserver.uk` gets no answer from 1.1.1.1 or 8.8.8.8 (Phase 8). | At your DNS provider, add an A record pointing `rag.erezserver.uk` to `94.159.133.104`. |
| 4 | **Caddy entry** | `/caddy/Caddyfile` is owned by root and there's no passwordless sudo (Phase 8). | `printf '\nrag.erezserver.uk {\n    reverse_proxy rag-frontend:80\n}\n' \| sudo tee -a /caddy/Caddyfile` then `docker exec caddy caddy reload --config /etc/caddy/Caddyfile`. Append it this way; an editor that replaces the file breaks Caddy's view of it. |
| 5 | **HTTPS check** | Waiting on #3 and #4. | `docker exec caddy caddy validate --config /etc/caddy/Caddyfile` and `curl -sI https://rag.erezserver.uk/api/health` |

## B. Google Drive import: optional, but the button stays hidden without it

| # | Not done | Why | Your action |
|---|---|---|---|
| 6 | **Picker API key and project number** | `GOOGLE_PICKER_API_KEY` and `GOOGLE_APP_ID` are still empty (Phases 2–8). | Enable the **Drive API** and **Picker API**. Create an API key restricted to the Picker API, with website restriction `https://rag.erezserver.uk/*`. Put the **project number** (all digits, not the project ID) into `GOOGLE_APP_ID`. |
| 7 | **Drive import never tested live** | Needs the real Picker and the Google consent popup (Phases 2, 6, 8). | Click *Google Drive* → consent popup → pick several files, including a Google Doc and a Sheet. They should show source *Drive* and reach `ready`. Also pick a `.zip`: it should appear under "Not imported" with a reason. |

## C. Things never seen working for real: check them once the app is live

| # | Not verified | Why | Your action |
|---|---|---|---|
| 8 | **Real Google sign-in and refusing other accounts** | Every phase used a dev session cookie, so it's covered only by tests (Phases 5–8). | Sign in with an account in `ALLOWED_EMAILS`, then with one that isn't. The second should get a 403 message. |
| 9 | **Answers from real models**: token streaming, `[n]` citations, reply language, the `sources` event | No provider keys existed then; a mock model was used (Phases 4, 7). Keys for OpenAI, Anthropic and Gemini are now set in `backend/.env`. | In chat, ask the same question in English and in Hebrew with one model from each provider. Each agent should cite only its own files. |
| 10 | **Model IDs in `OPENAI_MODELS` and `GEMINI_MODELS`** | IDs couldn't be checked without keys (Phases 0, 4). | Make sure every model you listed shows up and answers. A wrong ID gives "request failed". |
| 11 | **Reading images with a vision model** | No keys during Phase 3. Only the fallback to Tesseract was exercised, using an invalid key. | Upload an image or a scanned PDF. The file's `extraction` should be `vision`, not `ocr`. `VISION_MODEL` is empty, which is fine: it picks a model automatically. |
| 12 | **A real desktop browser** | Only headless Chrome 121 was used (Phases 6, 7). | This happens naturally while you do #7–#9. |
| 13 | **Mermaid diagrams in the READMEs** | Rendering was blocked; they were only checked by hand and by script (Phase 8). | After you push, look at the five diagrams on GitHub. |

## D. Housekeeping

| # | Item | Your action |
|---|---|---|
| 14 | `~/.docker` is owned by root with mode 700, so every docker command needs `DOCKER_CONFIG=/tmp/rag-docker-config` (Phase 1). | `sudo chown -R erez:erez /home/erez/.docker`, then the workaround is no longer needed. |
| 15 | `COOKIE_SECURE` | Keep it `true` for HTTPS. Set it to `false` only for plain-http testing through the tunnel. |
| 16 | `Plans/1 - init.md` shows as deleted in git. That predates the build sessions. Nothing has been committed. | Decide whether to keep that deletion, then commit and push. |

## E. Known limitations you're accepting (nothing to do)

- `.doc` and `.ppt` files aren't supported.
- In Hebrew PDFs, a number inside a right-to-left line can come out with one space in the wrong place. The required `pdftotext -layout` flag causes it (Phase 3).
- `LLM_REQUEST_TIMEOUT_MS` doesn't apply to Gemini, because the library has no timeout option (Phase 3).
- **Retry** sends the question again rather than regenerating the answer, so the failed pair stays in history. Errors loaded from history show a generic message (Phase 7).

## Suggested order

#1 → #3 → #2 → #4 → #5, then sign in and go through #7–#11.
