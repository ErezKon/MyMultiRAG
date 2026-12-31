import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';
import { config } from '../config';
import { getLogger } from '../utils/logger';

/**
 * Local sentence embeddings (`EMBEDDING_MODEL`, default `Xenova/multilingual-e5-small`, 384-dim)
 * via `@huggingface/transformers` on CPU (onnxruntime-node). The 8-bit ONNX variant is used
 * (`dtype: 'q8'` → `onnx/model_quantized.onnx`); files are cached in `EMBEDDING_CACHE_DIR`.
 * E5 needs prefixes: `passage: ` for indexed text, `query: ` for searches; mean pooling, L2-normalised.
 */
export type EmbeddingStatus = 'ready' | 'loading' | 'error';

const log = getLogger('[embeddings]');
const BATCH_SIZE = 16;

let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;
let status: EmbeddingStatus = 'loading';

/** Current state of the embedding model, as reported by `/api/health`. */
export function getEmbeddingStatus(): EmbeddingStatus {
    return status;
}

/** The singleton pipeline; a failed load is retried on the next call. */
function getExtractor(): Promise<FeatureExtractionPipeline> {
    if (!extractorPromise) {
        status = 'loading';
        env.cacheDir = config.EMBEDDING_CACHE_DIR;
        const started = Date.now();
        extractorPromise = (pipeline('feature-extraction', config.EMBEDDING_MODEL, { dtype: 'q8' }) as Promise<FeatureExtractionPipeline>).then(
            (extractor) => {
                status = 'ready';
                log.info(`model ${config.EMBEDDING_MODEL} ready in ${Date.now() - started} ms`);
                return extractor;
            },
            (err: unknown) => {
                status = 'error';
                extractorPromise = null;
                log.error(`failed to load ${config.EMBEDDING_MODEL}`, err);
                throw err;
            },
        );
    }
    return extractorPromise;
}

/** Start loading the model in the background (non-blocking; errors are logged and reflected in the status). */
export function warmUpEmbeddings(): void {
    getExtractor().catch(() => undefined);
}

async function embed(texts: string[]): Promise<number[][]> {
    const extractor = await getExtractor();
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
        const output = await extractor(texts.slice(i, i + BATCH_SIZE), { pooling: 'mean', normalize: true });
        vectors.push(...(output.tolist() as number[][]));
    }
    return vectors;
}

/** Embed document chunks (`"passage: "` prefix), in batches of 16. Vectors are L2-normalised. */
export function embedPassages(texts: string[]): Promise<number[][]> {
    return embed(texts.map((t) => `passage: ${t}`));
}

/** Embed a search query (`"query: "` prefix). */
export async function embedQuery(text: string): Promise<number[]> {
    const [vector] = await embed([`query: ${text}`]);
    return vector;
}

/** The model id stored on each chunk (`chunks.embeddingModel`). */
export function embeddingModelId(): string {
    return config.EMBEDDING_MODEL;
}
