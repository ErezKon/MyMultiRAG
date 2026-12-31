/**
 * Imported first by chat.test.ts (before `src/config` loads): a fake Anthropic key and model list
 * so the real model registry offers `claude-test-1`/`claude-test-2`. No request ever reaches a
 * provider: `createChatModel` and the RAG agent are mocked in that suite.
 */
process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';
process.env.ANTHROPIC_MODELS = 'claude-test-1,claude-test-2';
process.env.DEFAULT_MODEL = 'claude-test-2';
