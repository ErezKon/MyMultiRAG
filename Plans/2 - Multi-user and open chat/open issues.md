# Open issues of Plan 2: what is not done, why, and what you need to do

Compiled from the implementation reports in this folder (Phases 0–10). State on 2026-12-31, after you deployed.

**In short:** Plan 2 is live on `https://rag.erezserver.uk`, and the end-to-end checklist passes there. The server itself
still has a problem that can keep the app from starting again: do #1 soon.

## A. Do soon

| # | Issue | Why it matters | Your action |
|---|---|---|---|
| 1 | **The server still cannot start extra containers.** `docker run` failed 7 out of 7 times after the deployment: `failed to unshare remaining namespaces: No space left on device`. The host is out of PID namespaces. The probable cause (not proven) is the container `reactmap` of another project, which has restarted more than 84 600 times. | Your deployment worked probably because stopping the old containers freed just enough. After a crash or a restart, the app may not come back. | `docker stop reactmap`, then `docker run --rm --entrypoint true rag-rag-backend; echo $?`. It must print `0`. If it does not, reboot the server, or raise the limit: `sudo sysctl user.max_pid_namespaces=125928`. |
| 2 | **Plan 2 is not in git.** | The new version exists only as files on this server. | Review, commit and push. `db/backups/` and `backend/.env` are ignored. |
| 3 | **No backup of the new state.** The only one in `db/backups/` is from before Plan 2 (2026-12-31 13:25), and it has no uploaded files. | It lacks everything added since. | Run the two backup commands in `README.md` ("Backups"). |
| 4 | **The old images are still there** (`ac3d3b2b4826`, `fd91644360a4`, about 900 MB). They were kept on purpose: while #1 is open they are the quickest way back. Going back also needs the old database backup. | Only disk space. | After #1, when you are happy with the new version: `docker image prune -f --filter label=com.docker.compose.project=rag` |

## B. Still to check

| # | Not verified | Why | Your action |
|---|---|---|---|
| 5 | **A second real account** | `ALLOWED_EMAILS` has one entry. The separation of users was checked on a copy of the data and by tests. | Add an account to `ALLOWED_EMAILS` and as a test user in the Google console, then `docker-compose up -d` (after #1). It must see no agents and no conversations. |
| 6 | **The new pages in your own browser** | The live check used the API; the pages were seen only in headless Chrome, and never in dark mode. | Use *Models* and *Open chat* with an image, a PDF and web search. Open a few source links. |
| 7 | **The daily model refresh** | Covered by tests, but 24 hours have not passed. The refresh at startup and *Refresh now* work live. | After a day, `docker logs rag-backend 2>&1 \| grep 'models refreshed'` should show a new line. |
| 8 | **Full test script** | `./scripts/backend-test.sh` starts a container, so it fails until #1 is solved. The same typecheck and tests passed in another way, on the code that is now live. | Optional, after #1: run it. |

## C. Decisions for you

Changes in `backend/.env` need `docker-compose up -d`, which recreates the backend: solve #1 first.

| # | Topic | Options |
|---|---|---|
| 9 | **Models that never work with your key:** Google lists `gemini-2.5-*` but refuses them ("no longer available to new users"). The OpenAI `-healthcare` variants also crowd the top of the list. | Put `MODELS_EXCLUDE=gemini-2.5-*,*-healthcare` in `backend/.env`. |
| 10 | **Model that reads scans:** chosen automatically by price, today the free `gemma-4-26b-a4b-it`. Its Hebrew was correct in a small test, but it took 10–21 s per page. | Keep it, or set `VISION_MODEL=gemini-4-hydrogen` (about 4 s, paid). |
| 11 | **Old scans in "House":** 13 of the 28 files still have text from Tesseract (12 completely, 1 partly), because the vision model did not work before. | *Re-index* the scanned files to have them read again. |
| 12 | **OpenAI keeps answers:** the API now used (Responses) stores requests at OpenAI by default. | Accept it, or ask for the change: the library has a switch that turns storing off (`zdrEnabled`). |
| 13 | **Bundle size limits** in `frontend/angular.json` were raised tenfold during Phase 5, not by the plan. The app is 489 kB and still fits the old limit of 500 kB. | Keep them, or go back to 500 kB / 4 kB to get the warnings again. |

## D. Housekeeping

| # | Item | Your action |
|---|---|---|
| 14 | `OPENAI_MODELS`, `ANTHROPIC_MODELS` and `GEMINI_MODELS` are still in `backend/.env`, empty. They are ignored. | Delete the three lines. |
| 15 | `log.txt` (2.3 MB of container logs) is in git since the second commit. | If that was not intended: `git rm --cached log.txt` and add it to `.gitignore`. |

## E. Known limitations (nothing to do)

- **No credit balance or spending:** providers do not show it to normal API keys. Prices are for information only and
  do not include web searches.
- **Attachments and web search** exist only in open chat. A question needs text; files alone cannot be sent.
- **Attachments cost tokens again** with every further question, up to `CHAT_ATTACHMENTS_HISTORY_MAX_MB`.
- A **damaged image** can block an open chat, because it is sent again each time. Damaged PDFs are refused at upload.
- Files that were uploaded but never sent stay on disk until the conversation is deleted.
- **Web search:** the model decides whether to search, and may answer without links. Gemini's links are redirects. A
  very long Claude search can end early. *Stop* loses the links of that answer.
- The message "This model cannot use web search" was never seen with a real error.
- `LLM_REQUEST_TIMEOUT_MS` does not apply to Gemini (the library has no such option).
- An OpenAI-compatible gateway (`OPENAI_BASE_URL`) was tested only with mocks.
