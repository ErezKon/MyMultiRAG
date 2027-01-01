/**
 * Jest setup: a complete, fake environment so `src/config.ts` validates without a real `.env`.
 * Tests never touch the network or real secrets.
 */
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'error';
process.env.MONGO_INITDB_ROOT_USERNAME = 'test';
process.env.MONGO_INITDB_ROOT_PASSWORD = 'test-password';
process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';
process.env.ALLOWED_EMAILS = 'Allowed@Example.com, second@example.com';
process.env.SESSION_SECRET = 'x'.repeat(48);
process.env.COOKIE_SECURE = 'false';
// Phase 2: every test file gets its own throw-away upload dir; a 1 MB limit keeps the oversize test cheap.
process.env.UPLOAD_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'rag-uploads-'));
process.env.MAX_UPLOAD_MB = '1';
process.env.MAX_FILES_PER_UPLOAD = '3';
process.env.CHAT_ATTACHMENT_MAX_MB = '1';
process.env.CHAT_ATTACHMENTS_MAX_FILES = '2';
process.env.CHAT_ATTACHMENTS_HISTORY_MAX_MB = '1';
process.env.WEB_SEARCH_MAX_USES = '3';
