import fs from 'node:fs/promises';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { HumanMessage } from '@langchain/core/messages';
import { config } from '../config';
import { providerApiKey } from '../llm/catalog/provider-lists';
import { createChatModel } from '../llm/llm-provider';
import { contentToText } from '../llm/message-content';
import { bareRecord, findModel, listProviders, type ModelRecord, type ProviderId, type ResolvedModel } from '../llm/model-registry';
import { getLogger } from '../utils/logger';

const log = getLogger('[vision]');

/** Re-exported for existing callers/tests; lives in `llm/message-content.ts`. */
export { contentToText };

export const VISION_PROMPT =
    'Transcribe all text exactly, keeping the original language (Hebrew/English) and table structure as Markdown; ' +
    'then add one short paragraph describing non-text content. Output only the transcription and description.';

/** Provider of an explicitly configured `VISION_MODEL` that is not an offered model (by name). */
function providerByName(id: string): ProviderId {
    if (/claude/i.test(id)) return 'anthropic';
    if (/gemini/i.test(id)) return 'google';
    return 'openai';
}

/** Price used for ranking; a model without a known price comes last. */
const priceOf = (m: ModelRecord): number => (m.pricing ? m.pricing.input + m.pricing.output : Infinity);

/**
 * Choose the vision model from the current model snapshot:
 * - `VISION_MODEL=none` → `null` (Tesseract only);
 * - `VISION_MODEL=<id>` → that id: its provider from the offered models, else guessed from the name
 *   (`claude`→Anthropic, `gemini`→Google, otherwise OpenAI); `null` if that provider has no key;
 * - unset → the cheapest non-deprecated model that accepts images, of the first available provider
 *   in the order Gemini → Anthropic → OpenAI that has one; `null` when there is none.
 */
export function selectVisionModel(): ModelRecord | null {
    const wanted = config.VISION_MODEL;
    if (wanted?.toLowerCase() === 'none') return null;
    if (wanted) {
        const listed = findModel(wanted);
        if (listed) return listed;
        const provider = providerByName(wanted);
        return providerApiKey(provider) ? bareRecord(provider, wanted) : null;
    }
    for (const id of ['google', 'anthropic', 'openai'] as const) {
        const models = listProviders().find((p) => p.id === id)?.models ?? [];
        const usable = models.filter((m) => m.status !== 'deprecated' && m.input.image);
        if (usable.length) return usable.reduce((best, m) => (priceOf(m) < priceOf(best) ? m : best));
    }
    return null;
}

let cached: { model: BaseChatModel; info: ResolvedModel } | null | undefined;

/** The process-wide vision chat model (created once per model list), or `null` when vision is disabled. */
export function getVisionModel(): { model: BaseChatModel; info: ResolvedModel } | null {
    if (cached === undefined) {
        const info = selectVisionModel();
        cached = info ? { model: createChatModel(info), info } : null;
        log.info(info ? `vision model: ${info.provider}/${info.id}` : 'vision disabled (no provider or VISION_MODEL=none): Tesseract only');
    }
    return cached;
}

/** Forget the chosen model, so the next use picks again (the model list changed; tests). */
export function resetVisionModel(): void {
    cached = undefined;
}

/**
 * Transcribe an image with the vision model: one `HumanMessage` with the prompt and an
 * `image_url` data-URL part (accepted by ChatOpenAI, ChatAnthropic and ChatGoogle).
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
