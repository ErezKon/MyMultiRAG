# Phase 1 — Backend foundation (server, config, DB, auth)

Read `Plans/00-MASTER.md` and `Plans/1 - Implementation Report.md` first.


**Depends on:** 0.

**Build**
1. `package.json` (name `rag-backend`, `engines.node >=24`), scripts: `start` (`tsx src/index.ts`),
   `dev` (`tsx watch`), `typecheck` (`tsc --noEmit`), `test` (`jest --runInBand`). Dependencies:
   express, cookie-parser, helmet, express-rate-limit, zod, dotenv, mongoose, jsonwebtoken,
   google-auth-library, tsx. Dev: typescript@~5.9, jest, ts-jest, supertest and `@types/*`.
   `tsconfig.json` + `jest.config.js` modelled on `/AgenticDevTeam/{tsconfig.json,jest.config.js}`.
2. `config.ts` — zod schema over `process.env` for **all** A3 variables (later phases only consume).
   Export typed constants plus helpers `allowedEmails: Set<string>`, `isProd`.
3. `utils/` — logger, `AppError(status, code, message)`, error middleware, `assertObjectId`.
4. `db/connect.ts` (retry with backoff until Mongo is reachable) and all five models from A4.
5. Auth:
   - `google-verify.ts`: `new OAuth2Client(GOOGLE_CLIENT_ID).verifyIdToken({idToken, audience})`;
     require `email_verified === true`; 403 `EMAIL_NOT_ALLOWED` if not in `ALLOWED_EMAILS`.
   - `session.ts`: sign/verify a JWT `{email,name,picture}` with `SESSION_SECRET`, expiry
     `SESSION_TTL_DAYS`; cookie `rag_session`: `httpOnly`, `sameSite:'strict'`,
     `secure: COOKIE_SECURE`, `path:'/'`.
   - `auth.middleware.ts`: `requireAuth` sets `req.user`; 401 otherwise.
   - `auth.routes.ts`: the three auth endpoints; rate-limit `POST /auth/google` (20/min/IP).
6. `app.ts`: `trust proxy` = 2 (nginx + Caddy), helmet, JSON body limit 1 MB, cookie-parser,
   public routes (`/api/health`, `/api/config/public`, `/api/auth/*`), then `requireAuth`, then
   routers (added by later phases), 404 handler, error middleware.
7. `Dockerfile`: `node:24-bookworm-slim`; `apt-get install -y --no-install-recommends poppler-utils
   tesseract-ocr tesseract-ocr-heb tesseract-ocr-eng wget ca-certificates`; `npm ci`; copy
   `tsconfig.json` + `src/`; run as user `node` (uid 1000) with `/app/data` owned by it;
   `EXPOSE 3000`; `CMD ["npx","tsx","src/index.ts"]`. `.dockerignore`: node_modules, data, tests, .env.
8. Compose service `rag-backend`: build `./backend`, `container_name: rag-backend`,
   `env_file: ./backend/.env`, volumes `./backend/data:/app/data`, `depends_on` mongo healthy,
   healthcheck `wget -q --spider http://localhost:3000/api/health`, network `rag_internal`, no ports.
9. Tests (jest, no network): config parsing (missing required var fails clearly), session
   sign/verify/expiry, `requireAuth` (no cookie / bad cookie / good cookie), allow-list check with
   `verifyIdToken` mocked, error middleware shape.

**Acceptance**
- `./scripts/node.sh backend npm run typecheck` and `npm test` pass.
- `docker-compose up -d --build rag-mongo rag-backend` → both healthy.
- `docker exec rag-backend wget -qO- http://localhost:3000/api/health` → `status: ok, mongo: up`.
- `…/api/agents` without a cookie → 401 in the A5 error shape.

At the end of this phase append a section to `Plans/1 - Implementation Report.md` (see "How to execute" step 3).
