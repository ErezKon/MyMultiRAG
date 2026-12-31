import { ChatAnthropic } from '@langchain/anthropic';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { ChatOpenAI } from '@langchain/openai';
import { config } from '../config';
import { getLogger } from '../utils/logger';
import type { ResolvedModel } from './model-registry';

/**
 * LangChain chat model factory (ported and simplified from the AgenticDevTeam reference): the
 * provider comes from the model registry, not from guessing by name. No sampling parameters are
 * ever set (newer Claude models reject `temperature`/`topP`; defaults are fine everywhere).
 */
const log = getLogger('[llm]');

export interface ChatModelOptions {
    /** Output token cap; defaults to `LLM_MAX_OUTPUT_TOKENS`. */
    maxTokens?: number;
}

/**
 * Create a chat model for a registry-resolved model.
 * @param model provider + id, as returned by `resolveModel`/`findModel`
 */
export function createChatModel(model: ResolvedModel, opts: ChatModelOptions = {}): BaseChatModel {
    const maxTokens = opts.maxTokens ?? config.LLM_MAX_OUTPUT_TOKENS;
    const timeout = config.LLM_REQUEST_TIMEOUT_MS;
    log.debug(`creating ${model.provider} model "${model.id}"`);

    switch (model.provider) {
        case 'anthropic':
            return new ChatAnthropic({
                model: model.id,
                anthropicApiKey: config.ANTHROPIC_API_KEY,
                maxTokens,
                maxRetries: 2,
                // Anthropic times out long non-streaming requests; streaming also gives token deltas.
                streaming: true,
                clientOptions: {
                    timeout,
                    ...(config.ANTHROPIC_BASE_URL ? { baseURL: config.ANTHROPIC_BASE_URL } : {}),
                },
            });
        case 'google':
            return new ChatGoogleGenerativeAI({
                model: model.id,
                apiKey: config.GOOGLE_API_KEY,
                maxOutputTokens: maxTokens,
                maxRetries: 2,
            });
        case 'openai':
            return new ChatOpenAI({
                model: model.id,
                apiKey: config.OPENAI_API_KEY,
                maxTokens,
                maxRetries: 2,
                timeout,
                ...(config.OPENAI_BASE_URL ? { configuration: { baseURL: config.OPENAI_BASE_URL } } : {}),
            });
    }
}
