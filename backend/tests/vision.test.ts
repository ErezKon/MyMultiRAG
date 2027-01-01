import path from 'node:path';
import { HumanMessage } from '@langchain/core/messages';
import { config } from '../src/config';
import { contentToText, getVisionModel, resetVisionModel, selectVisionModel, transcribeImage, VISION_PROMPT } from '../src/ingestion/vision';
import { onModelsChanged, setModelSnapshot } from '../src/llm/catalog/catalog.service';
import { bareRecord, type ModelRecord, type ProviderId } from '../src/llm/model-registry';
import { modelRecord, providerInfo } from './helpers';

const KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GOOGLE_API_KEY', 'VISION_MODEL'] as const;

/** A model that accepts images, with the given input + output price (`null` = unknown). */
const eye = (provider: ProviderId, id: string, price: number | null, overrides: Partial<ModelRecord> = {}): ModelRecord =>
    modelRecord(provider, id, {
        input: { image: true, pdf: false },
        pricing: price === null ? null : { input: price / 4, output: (price * 3) / 4 },
        ...overrides,
    });

afterEach(() => {
    for (const key of KEYS) config[key] = undefined;
    setModelSnapshot([], null);
});

describe('selectVisionModel', () => {
    const openai = providerInfo('openai', [eye('openai', 'gpt-a', 8), eye('openai', 'gpt-b', 2)]);
    const anthropic = providerInfo('anthropic', [eye('anthropic', 'claude-a', 30), eye('anthropic', 'claude-b', 6)]);
    const google = providerInfo('google', [eye('google', 'gemini-a', 10), eye('google', 'gemini-b', 4)]);

    it('returns null without any model', () => {
        expect(selectVisionModel()).toBeNull();
    });

    it('prefers Gemini → Anthropic → OpenAI, using the cheapest model of that provider', () => {
        setModelSnapshot([openai, anthropic, google]);
        expect(selectVisionModel()).toMatchObject({ provider: 'google', id: 'gemini-b' });
        setModelSnapshot([openai, anthropic]);
        expect(selectVisionModel()).toMatchObject({ provider: 'anthropic', id: 'claude-b' });
        setModelSnapshot([openai]);
        expect(selectVisionModel()).toMatchObject({ provider: 'openai', id: 'gpt-b' });
    });

    it('ignores deprecated and text-only models, and uses an unpriced one only as a last resort', () => {
        const old = eye('google', 'gemini-old', 0, { status: 'deprecated' });
        const textOnly = eye('google', 'gemini-text', 0, { input: { image: false, pdf: false } });
        const unpriced = eye('google', 'gemini-unpriced', null);
        setModelSnapshot([providerInfo('google', [unpriced, old, textOnly, eye('google', 'gemini-a', 10)])]);
        expect(selectVisionModel()).toMatchObject({ id: 'gemini-a' });
        setModelSnapshot([providerInfo('google', [old, textOnly, unpriced])]);
        expect(selectVisionModel()).toMatchObject({ id: 'gemini-unpriced' });
        setModelSnapshot([openai, providerInfo('google', [old, textOnly])]);
        expect(selectVisionModel()).toMatchObject({ provider: 'openai' });
    });

    it.each(['none', 'NONE'])('VISION_MODEL=%s disables vision', (value) => {
        setModelSnapshot([google]);
        config.VISION_MODEL = value;
        expect(selectVisionModel()).toBeNull();
    });

    it('VISION_MODEL picks an offered id, or another id by name when that provider has a key', () => {
        setModelSnapshot([openai, anthropic, google]);
        config.VISION_MODEL = 'claude-a';
        expect(selectVisionModel()).toMatchObject({ provider: 'anthropic', id: 'claude-a' });
        config.VISION_MODEL = 'claude-x';
        expect(selectVisionModel()).toBeNull();
        for (const key of KEYS) config[key] = 'k';
        config.VISION_MODEL = 'gemini-other';
        expect(selectVisionModel()).toEqual(bareRecord('google', 'gemini-other'));
        config.VISION_MODEL = 'some-vlm';
        expect(selectVisionModel()).toEqual(bareRecord('openai', 'some-vlm'));
    });

    it('getVisionModel keeps its choice until resetVisionModel', () => {
        resetVisionModel();
        expect(getVisionModel()).toBeNull();
        config.ANTHROPIC_API_KEY = 'k';
        const unsubscribe = onModelsChanged(resetVisionModel);
        setModelSnapshot([anthropic]);
        expect(getVisionModel()?.info).toMatchObject({ id: 'claude-b' });
        unsubscribe();
        setModelSnapshot([]);
        expect(getVisionModel()?.info).toMatchObject({ id: 'claude-b' });
        resetVisionModel();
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

    it('ignores reasoning: thinking blocks and Gemini thoughts', () => {
        const thought = { type: 'text', text: 'let me think', thought: true };
        expect(contentToText([{ type: 'thinking', thinking: 'hm' }, thought, { type: 'text', text: 'answer', thoughtSignature: 's' }])).toBe('answer');
    });
});
