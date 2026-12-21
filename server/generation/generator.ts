import { GoogleGenAI } from '@google/genai';
import { getConfig } from '../config.ts';
import { createLogger } from '../logger.ts';
import { runHybridSearch, type HybridResult } from '../retrieval/hybrid.ts';
import {
  deriveConfidence,
  verifyCitations,
  type AnswerConfidence,
  type ClaimedCitation,
  type RejectedCitation,
  type VerifiedCitation,
} from './citation.ts';
import {
  buildContextSources,
  formatGroundedUserPrompt,
  STRICT_RAG_SYSTEM_INSTRUCTION,
} from './prompt.ts';

const log = createLogger('generator');

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your key in Settings > Secrets to generate embeddings and grounded answers.',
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

export function isGenerationConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim());
}

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|RESOURCE_EXHAUSTED|503|UNAVAILABLE|500|timeout|ECONNRESET|fetch failed/i.test(msg);
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface GroundedQueryResponse {
  query: string;
  answer_text: string;
  grounded: boolean;
  confidence: AnswerConfidence;
  model: string;
  citations: VerifiedCitation[];
  rejected_citations: RejectedCitation[];
  citation_accuracy: number;
  inline_labels_invalid: string[];
  sources_used: Array<{
    label: string;
    chunk_id: string;
    doc_id: string;
    source: string;
    title: string;
    page?: number;
    section?: string;
  }>;
  retrieval_trace: {
    candidate_count: number;
    top_k: number;
    rrf_k: number;
    reranker: { enabled: boolean; model: string; used: boolean; fallback: boolean };
    chunks: Array<HybridResult & { label: string }>;
  };
  latency_ms: {
    dense: number;
    bm25: number;
    rerank: number;
    retrieve: number;
    generate: number;
    verify: number;
    total: number;
  };
}

interface RawLlmAnswerPayload {
  answer_text?: string;
  grounded?: boolean;
  confidence?: string;
  citations?: ClaimedCitation[];
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    answer_text: {
      type: 'string',
      description:
        'Concise answer grounded strictly in the provided Context Sources, referencing sources inline as [S1], [S2], etc.',
    },
    grounded: {
      type: 'boolean',
      description: 'True only if the answer is directly supported by the provided context.',
    },
    confidence: {
      type: 'string',
      enum: ['high', 'medium', 'low', 'insufficient_context'],
      description: 'Groundedness confidence based strictly on retrieved context evidence.',
    },
    citations: {
      type: 'array',
      description: 'Exact verbatim quotes from the provided Context Sources supporting the answer.',
      items: {
        type: 'object',
        properties: {
          source_label: {
            type: 'string',
            description: 'Source label such as S1 or S2.',
          },
          chunk_id: {
            type: 'string',
            description: 'Exact chunk_id copied from the source block.',
          },
          quote: {
            type: 'string',
            description: 'Verbatim substring copied character-for-character from that source text.',
          },
        },
        required: ['source_label', 'chunk_id', 'quote'],
      },
    },
  },
  required: ['answer_text', 'grounded', 'confidence', 'citations'],
};

function parseStructuredAnswer(rawText: string): RawLlmAnswerPayload {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('Model returned an empty answer payload.');
  }
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  return JSON.parse(candidate) as RawLlmAnswerPayload;
}

export async function runGroundedQuery(params: {
  query: string;
  topK?: number;
  candidateCount?: number;
  rrfK?: number;
  docId?: string;
  rerank?: boolean;
  rerankerModel?: string;
}): Promise<GroundedQueryResponse> {
  const query = params.query.trim();
  if (!query) throw new Error('Query cannot be empty.');
  if (query.length > 2000) throw new Error('Query must be 2000 characters or fewer.');

  const cfg = getConfig();
  const maxContext = Math.max(
    1,
    Math.min(12, Math.round(params.topK ?? cfg.generation.max_context_chunks ?? cfg.retrieval.hybrid_top_k)),
  );
  const model = cfg.generation.model || 'gemini-helium';
  const maxRetries = cfg.generation.max_retries ?? 2;
  const totalStart = performance.now();

  // Fail fast with clear error before hitting retrieval if key is absent
  const ai = getClient();

  const hybrid = await runHybridSearch({
    query,
    topK: maxContext,
    candidateCount: params.candidateCount,
    rrfK: params.rrfK,
    docId: params.docId,
    rerank: params.rerank,
    rerankerModel: params.rerankerModel,
  });

  const contextSources = buildContextSources(hybrid.results);
  const labeledChunks = contextSources.map(({ label, chunk }) => ({ label, ...chunk }));

  if (contextSources.length === 0) {
    const totalMs = Number((performance.now() - totalStart).toFixed(2));
    return {
      query,
      answer_text:
        'I cannot answer this question because no relevant document chunks were retrieved from the current index. Upload or embed documents first, then retry.',
      grounded: false,
      confidence: 'insufficient_context',
      model,
      citations: [],
      rejected_citations: [],
      citation_accuracy: 0,
      inline_labels_invalid: [],
      sources_used: [],
      retrieval_trace: {
        candidate_count: hybrid.candidate_count,
        top_k: hybrid.top_k,
        rrf_k: hybrid.rrf_k,
        reranker: hybrid.reranker,
        chunks: [],
      },
      latency_ms: {
        dense: hybrid.latency_ms.dense,
        bm25: hybrid.latency_ms.bm25,
        rerank: hybrid.latency_ms.rerank,
        retrieve: hybrid.latency_ms.total,
        generate: 0,
        verify: 0,
        total: totalMs,
      },
    };
  }

  const userPrompt = formatGroundedUserPrompt(query, contextSources);
  const genStart = performance.now();

  let rawOutput = '';
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const interaction = await ai.interactions.create({
        model,
        system_instruction: STRICT_RAG_SYSTEM_INSTRUCTION,
        input: userPrompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RESPONSE_SCHEMA,
        },
        generation_config: {
          thinking_level: 'low',
        },
      });
      rawOutput = interaction.output_text ?? '';
      if (!rawOutput.trim()) {
        throw new Error(`Model "${model}" returned an empty response.`);
      }
      break;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isRetryableError(err)) {
        const delayMs = Math.min(3500, 450 * 2 ** attempt);
        log.warn('Transient generation error; retrying', {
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

  const generateMs = Number((performance.now() - genStart).toFixed(2));
  if (!rawOutput.trim()) {
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    log.error('Grounded generation failed', { model, error: message });
    throw new Error(`Generation failed (${model}): ${message}`);
  }

  const verifyStart = performance.now();
  let parsed: RawLlmAnswerPayload;
  try {
    parsed = parseStructuredAnswer(rawOutput);
  } catch (err) {
    log.warn('Model returned invalid JSON; propagating explicit error', {
      error: err instanceof Error ? err.message : String(err),
    });
    throw new Error('Grounded generation returned malformed JSON. Please retry the query.');
  }

  const answerText = String(parsed.answer_text ?? '').trim();
  const claimedCitations = Array.isArray(parsed.citations) ? parsed.citations : [];
  const verification = verifyCitations(answerText, claimedCitations, contextSources);
  const verifyMs = Number((performance.now() - verifyStart).toFixed(2));

  const topDenseScore = hybrid.results[0]?.score_dense ?? null;
  const modelGrounded = Boolean(parsed.grounded);
  const confidence = deriveConfidence({
    modelGrounded,
    modelConfidence: parsed.confidence,
    verifiedCount: verification.verified.length,
    rejectedCount: verification.rejected.length,
    topDenseScore,
  });

  const effectiveGrounded =
    modelGrounded && (!cfg.generation.require_citations || verification.verified.length > 0);

  const totalMs = Number((performance.now() - totalStart).toFixed(2));
  log.info('Completed grounded query', {
    model,
    chunks_used: contextSources.length,
    verified_citations: verification.verified.length,
    rejected_citations: verification.rejected.length,
    confidence,
    total_ms: totalMs,
  });

  return {
    query,
    answer_text: answerText,
    grounded: effectiveGrounded,
    confidence,
    model,
    citations: verification.verified,
    rejected_citations: verification.rejected,
    citation_accuracy: verification.citation_accuracy,
    inline_labels_invalid: verification.inline_labels_invalid,
    sources_used: verification.sources_used,
    retrieval_trace: {
      candidate_count: hybrid.candidate_count,
      top_k: hybrid.top_k,
      rrf_k: hybrid.rrf_k,
      reranker: hybrid.reranker,
      chunks: labeledChunks,
    },
    latency_ms: {
      dense: hybrid.latency_ms.dense,
      bm25: hybrid.latency_ms.bm25,
      rerank: hybrid.latency_ms.rerank,
      retrieve: hybrid.latency_ms.total,
      generate: generateMs,
      verify: verifyMs,
      total: totalMs,
    },
  };
}
