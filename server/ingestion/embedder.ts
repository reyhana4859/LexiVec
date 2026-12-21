import { GoogleGenAI } from '@google/genai';
import { getConfig } from '../config.ts';
import { createLogger } from '../logger.ts';

const log = createLogger('embedder');

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets to generate embeddings.',
    );
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

export function isEmbeddingConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

export function computeVectorNorm(values: number[]): number {
  let sumSq = 0;
  for (let i = 0; i < values.length; i += 1) {
    sumSq += values[i] * values[i];
  }
  return Math.sqrt(sumSq);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|RESOURCE_EXHAUSTED|503|UNAVAILABLE|500|timeout|ECONNRESET|fetch failed/i.test(msg);
}

export async function embedSingleText(text: string): Promise<{
  model: string;
  values: number[];
  dim: number;
  norm: number;
}> {
  const cfg = getConfig();
  const model = cfg.embeddings.model || 'gemini-embedding-2';
  const maxRetries = cfg.embeddings.max_retries ?? 3;
  const ai = getClient();
  const cleanText = text.trim();

  if (!cleanText) {
    throw new Error('Cannot embed empty text');
  }

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await ai.models.embedContent({
        model,
        contents: cleanText,
      });

      const values = response.embeddings?.[0]?.values;
      if (!Array.isArray(values) || values.length === 0) {
        throw new Error(`Embedding model "${model}" returned an empty vector.`);
      }

      return {
        model,
        values,
        dim: values.length,
        norm: computeVectorNorm(values),
      };
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isRetryableError(err)) {
        const delayMs = Math.min(4000, 400 * 2 ** attempt);
        log.warn('Transient embedding error; retrying', {
          attempt: attempt + 1,
          delay_ms: delayMs,
          error: err instanceof Error ? err.message : String(err),
        });
        await sleep(delayMs);
        continue;
      }
      break;
    }
  }

  const message = lastError instanceof Error ? lastError.message : String(lastError);
  log.error('Embedding generation failed', { model, error: message });
  throw new Error(`Embedding failed (${model}): ${message}`);
}

export async function embedManyTexts(
  texts: string[],
  concurrency = 4,
): Promise<Array<{ model: string; values: number[]; dim: number; norm: number }>> {
  const cfg = getConfig();
  const safeConcurrency = Math.max(1, Math.min(concurrency, cfg.embeddings.batch_size || 6, 8));
  const results: Array<{ model: string; values: number[]; dim: number; norm: number }> = new Array(
    texts.length,
  );

  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < texts.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await embedSingleText(texts[idx]);
    }
  };

  const workers = Array.from({ length: Math.min(safeConcurrency, texts.length) }, () => worker());
  await Promise.all(workers);

  log.info('Embedded text batch', {
    count: texts.length,
    model: cfg.embeddings.model,
    dim: results[0]?.dim ?? 0,
  });
  return results;
}
