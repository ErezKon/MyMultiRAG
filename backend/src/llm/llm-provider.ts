import { ChatAnthropic } from '@langchain/anthropic';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatGoogle } from '@langchain/google';
import { ChatOpenAI } from '@langchain/openai';
import { config } from '../config';
import { getLogger } from '../utils/logger';
import type { ModelRecord } from './model-registry';
import { outputCap, reasoningFields, usesResponsesApi } from './reasoning';

/**
 * LangChain chat model factory (ported and simplified from the AgenticDevTeam reference): the
 * provider comes from the model registry, not from guessing by name. No sampling parameters are
 * ever set (newer Claude models reject `temperature`/`topP`; defaults are fine everywhere).
 */
const log = getLogger('[llm]');

export interface ChatModelOptions {
    /** Output token cap; default: see `outputCap` in `reasoning.ts`. */
    maxTokens?: number;
    /** Reasoning level; ignored when the model does not offer it. `null` = the model's default. */
    reasoning?: string | null;
}

/**
 * Create a chat model for an offered model.
 * @param model as returned by `resolveModel`/`findModel`, or a `bareRecord` for an id that is not offered
 */
export function createChatModel(model: ModelRecord, opts: ChatModelOptions = {}): BaseChatModel {
    const maxTokens = opts.maxTokens ?? outputCap(model, opts.reasoning, config);
    const reasoning = reasoningFields(model, opts.reasoning);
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
                ...reasoning,
            });
        case 'google':
            // This class has no timeout option, so LLM_REQUEST_TIMEOUT_MS does not apply.
            return new ChatGoogle({
                model: model.id,
                apiKey: config.GOOGLE_API_KEY,
                maxOutputTokens: maxTokens,
                maxRetries: 2,
                ...reasoning,
            });
        case 'openai':
            return new ChatOpenAI({
                model: model.id,
                apiKey: config.OPENAI_API_KEY,
                maxTokens,
                maxRetries: 2,
                timeout,
                // Current reasoning models accept tools only through the Responses API.
                useResponsesApi: usesResponsesApi(config),
                ...reasoning,
                ...(config.OPENAI_BASE_URL ? { configuration: { baseURL: config.OPENAI_BASE_URL } } : {}),
            });
    }
}
