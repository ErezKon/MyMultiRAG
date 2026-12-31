import path from 'node:path';
import { HumanMessage } from '@langchain/core/messages';
import { contentToText, selectVisionModel, transcribeImage, VISION_PROMPT } from '../src/ingestion/vision';

const base = {
    VISION_MODEL: undefined as string | undefined,
    OPENAI_API_KEY: undefined as string | undefined,
    OPENAI_MODELS: ['gpt-a', 'gpt-b'],
    ANTHROPIC_API_KEY: undefined as string | undefined,
    ANTHROPIC_MODELS: ['claude-sonnet-5-5', 'claude-haiku-5-5'],
    GOOGLE_API_KEY: undefined as string | undefined,
    GEMINI_MODELS: ['gemini-a'],
    DEFAULT_MODEL: undefined as string | undefined,
};

describe('selectVisionModel', () => {
    it('returns null without any provider key', () => {
        expect(selectVisionModel(base)).toBeNull();
    });

    it('prefers Gemini → Anthropic → OpenAI, using the first id of that provider', () => {
        const all = { ...base, OPENAI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k', GOOGLE_API_KEY: 'k' };
        expect(selectVisionModel(all)).toEqual({ provider: 'google', id: 'gemini-a' });
        expect(selectVisionModel({ ...all, GOOGLE_API_KEY: undefined })).toEqual({ provider: 'anthropic', id: 'claude-sonnet-5-5' });
        expect(selectVisionModel({ ...base, OPENAI_API_KEY: 'k' })).toEqual({ provider: 'openai', id: 'gpt-a' });
    });

    it('skips a provider whose key is set but whose list is empty', () => {
        expect(selectVisionModel({ ...base, GOOGLE_API_KEY: 'k', GEMINI_MODELS: [], OPENAI_API_KEY: 'k' })).toEqual({ provider: 'openai', id: 'gpt-a' });
    });

    it('VISION_MODEL=none disables vision', () => {
        expect(selectVisionModel({ ...base, VISION_MODEL: 'none', GOOGLE_API_KEY: 'k' })).toBeNull();
        expect(selectVisionModel({ ...base, VISION_MODEL: 'NONE', GOOGLE_API_KEY: 'k' })).toBeNull();
    });

    it('VISION_MODEL picks a listed id, or an unlisted id by name when that provider has a key', () => {
        const keys = { ...base, OPENAI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k', GOOGLE_API_KEY: 'k' };
        expect(selectVisionModel({ ...keys, VISION_MODEL: 'claude-haiku-5-5' })).toEqual({ provider: 'anthropic', id: 'claude-haiku-5-5' });
        expect(selectVisionModel({ ...keys, VISION_MODEL: 'gemini-other' })).toEqual({ provider: 'google', id: 'gemini-other' });
        expect(selectVisionModel({ ...keys, VISION_MODEL: 'some-vlm' })).toEqual({ provider: 'openai', id: 'some-vlm' });
        expect(selectVisionModel({ ...base, VISION_MODEL: 'claude-x' })).toBeNull();
    });
});

describe('transcribeImage', () => {
    const png = path.join(__dirname, 'fixtures', 'hebrew-english.png');

    it('returns null when vision is disabled', async () => {
        expect(await transcribeImage(png, 'image/png', null)).toBeNull();
    });

    it('sends one HumanMessage with the prompt and an image_url data-URL part', async () => {
        const invoke = jest.fn().mockResolvedValue({ content: [{ type: 'text', text: ' שלום Hello ' }] });
        const vision = { model: { invoke } as never, info: { provider: 'google' as const, id: 'gemini-a' } };
        expect(await transcribeImage(png, 'image/png', vision)).toBe('שלום Hello');

        const [messages] = invoke.mock.calls[0];
        expect(messages).toHaveLength(1);
        expect(messages[0]).toBeInstanceOf(HumanMessage);
        const [textPart, imagePart] = messages[0].content;
        expect(textPart).toEqual({ type: 'text', text: VISION_PROMPT });
        expect(imagePart.type).toBe('image_url');
        expect(imagePart.image_url.url).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
    });

    it('propagates provider errors (the caller falls back to Tesseract)', async () => {
        const vision = { model: { invoke: jest.fn().mockRejectedValue(new Error('401 invalid key')) } as never, info: { provider: 'openai' as const, id: 'gpt-a' } };
        await expect(transcribeImage(png, 'image/png', vision)).rejects.toThrow('401 invalid key');
    });
});

describe('contentToText', () => {
    it('handles strings and content-block arrays', () => {
        expect(contentToText('abc')).toBe('abc');
        expect(contentToText([{ type: 'text', text: 'a' }, { type: 'image_url' }, { type: 'text', text: 'b' }])).toBe('ab');
        expect(contentToText(undefined)).toBe('');
    });
});
