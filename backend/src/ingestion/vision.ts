import fs from 'node:fs/promises';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage } from '@langchain/core/messages';
import { config, type AppConfig } from '../config';
import { createChatModel } from '../llm/llm-provider';
import { contentToText } from '../llm/message-content';
import { findModel, listProviders, type ProviderId, type ResolvedModel } from '../llm/model-registry';
import { getLogger } from '../utils/logger';

const log = getLogger('[vision]');

/** Re-exported for existing callers/tests; lives in `llm/message-content.ts`. */
export { contentToText };

export const VISION_PROMPT =
    'Transcribe all text exactly, keeping the original language (Hebrew/English) and table structure as Markdown; ' +
    'then add one short paragraph describing non-text content. Output only the transcription and description.';

type VisionConfig = Pick<
    AppConfig,
    | 'VISION_MODEL'
    | 'OPENAI_API_KEY'
    | 'OPENAI_MODELS'
    | 'ANTHROPIC_API_KEY'
    | 'ANTHROPIC_MODELS'
    | 'GOOGLE_API_KEY'
    | 'GEMINI_MODELS'
    | 'DEFAULT_MODEL'
>;

const KEY_OF: Record<ProviderId, keyof VisionConfig> = {
    openai: 'OPENAI_API_KEY',
    anthropic: 'ANTHROPIC_API_KEY',
    google: 'GOOGLE_API_KEY',
};

/** Provider of an explicitly configured `VISION_MODEL` that is not in any model list (by name). */
function providerByName(id: string): ProviderId {
    if (/claude/i.test(id)) return 'anthropic';
    if (/gemini/i.test(id)) return 'google';
    return 'openai';
}

/**
 * Choose the vision model (pure, for tests):
 * - `VISION_MODEL=none` → `null` (Tesseract only);
 * - `VISION_MODEL=<id>` → that id: its provider from the model lists, else guessed from the name
 *   (`claude`→Anthropic, `gemini`→Google, otherwise OpenAI); `null` if that provider has no key;
 * - unset → the first id of the first available provider in the order Gemini → Anthropic → OpenAI;
 *   `null` when no provider is available.
 */
export function selectVisionModel(cfg: VisionConfig = config): ResolvedModel | null {
    const wanted = cfg.VISION_MODEL?.trim();
    if (wanted && wanted.toLowerCase() === 'none') return null;
    if (wanted) {
        const listed = findModel(wanted, cfg);
        if (listed) return listed;
        const provider = providerByName(wanted);
        return cfg[KEY_OF[provider]] ? { provider, id: wanted } : null;
    }
    const available = listProviders(cfg);
    for (const id of ['google', 'anthropic', 'openai'] as const) {
        const p = available.find((x) => x.id === id);
        if (p) return { provider: p.id, id: p.models[0].id };
    }
    return null;
}

let cached: { model: BaseChatModel; info: ResolvedModel } | null | undefined;

/** The process-wide vision chat model (created once), or `null` when vision is disabled. */
export function getVisionModel(): { model: BaseChatModel; info: ResolvedModel } | null {
    if (cached === undefined) {
        const info = selectVisionModel();
        cached = info ? { model: createChatModel(info), info } : null;
        log.info(info ? `vision model: ${info.provider}/${info.id}` : 'vision disabled (no provider or VISION_MODEL=none): Tesseract only');
    }
    return cached;
}

/** Reset the cached model (tests). */
export function resetVisionModel(): void {
    cached = undefined;
}

/**
 * Transcribe an image with the vision model: one `HumanMessage` with the prompt and an
 * `image_url` data-URL part (accepted by ChatOpenAI, ChatAnthropic and ChatGoogleGenerativeAI).
 * @returns the transcription, or `null` when vision is disabled
 * @throws whatever the provider throws (the caller falls back to Tesseract)
 */
export async function transcribeImage(imagePath: string, mimeType: string, vision = getVisionModel()): Promise<string | null> {
    if (!vision) return null;
    const base64 = (await fs.readFile(imagePath)).toString('base64');
    const message = new HumanMessage({
        content: [
            { type: 'text', text: VISION_PROMPT },
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64}` } },
        ],
    });
    const response = await vision.model.invoke([message]);
    return contentToText(response.content).trim();
}
