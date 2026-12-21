import fs from 'node:fs';
import path from 'node:path';
import { isEmbeddingConfigured } from '../ingestion/embedder.ts';
import { bm25Index } from '../retrieval/bm25.ts';
import { runDenseSearch } from '../retrieval/dense.ts';
import { runHybridSearch } from '../retrieval/hybrid.ts';
import { metadataStore } from '../store/metadata_store.ts';

export type EvalSplit = 'golden' | 'dev' | 'test' | 'all';
export type EvalMethod = 'bm25' | 'dense' | 'hybrid';

export interface EvalQuestion {
  id: string;
  type: 'semantic' | 'exact' | 'mixed';
  split: 'dev' | 'test';
  question: string;
  relevant_sources: string[];
}

export interface EvalMethodSummary {
  method: EvalMethod;
  available: boolean;
  error?: string;
  queries: number;
  recall_at_5: number;
  mrr: number;
  ndcg_at_5: number;
  avg_latency_ms: number;
  by_type: Record<
    'semantic' | 'exact' | 'mixed',
    { queries: number; recall_at_5: number; mrr: number; ndcg_at_5: number }
  >;
}

export interface EvalQuestionRow {
  id: string;
  type: 'semantic' | 'exact' | 'mixed';
  question: string;
  relevant_sources: string[];
  methods: Record<
    EvalMethod,
    {
      available: boolean;
      hit_at_5: boolean;
      rank: number | null;
      top_sources: string[];
      recall_at_5: number;
      mrr: number;
      ndcg_at_5: number;
      latency_ms: number;
      error?: string;
    }
  >;
}

export interface EvalRunResponse {
  split: EvalSplit;
  total_questions: number;
  dense_enabled: boolean;
  dense_skipped_reason?: string;
  corpus_documents: number;
  corpus_chunks: number;
  summary: EvalMethodSummary[];
  questions: EvalQuestionRow[];
  ran_at: string;
}

const QUESTIONS_PATH = path.resolve(process.cwd(), 'evaluation', 'questions.json');

// Curated 10-question golden set spanning semantic, exact, and mixed queries across core docs
const GOLDEN_IDS = new Set([
  'q01',
  'q02',
  'q04',
  'q06',
  'q13',
  'q14',
  'q17',
  'q25',
  'q26',
  'q27',
]);

export function loadEvalQuestions(split: EvalSplit = 'golden'): EvalQuestion[] {
  const raw = fs.readFileSync(QUESTIONS_PATH, 'utf8');
  const parsed = JSON.parse(raw) as { questions: EvalQuestion[] };
  if (split === 'golden') {
    return parsed.questions.filter((q) => GOLDEN_IDS.has(q.id));
  }
  if (split === 'all') {
    return parsed.questions;
  }
  return parsed.questions.filter((q) => q.split === split);
}

function computeMetrics(sources: string[], relevant: string[]) {
  const relSet = new Set(relevant);
  const deduped = [...new Set(sources.filter(Boolean))];
  const hits: number[] = deduped.map((src) => (relSet.has(src) ? 1 : 0));
  const firstIdx = hits.indexOf(1);
  const dcg = hits.slice(0, 5).reduce((sum, hit, i) => sum + hit / Math.log2(i + 2), 0);
  const ideal = Array.from(
    { length: Math.min(5, relevant.length) },
    (_, i) => 1 / Math.log2(i + 2),
  ).reduce((a, b) => a + b, 0);

  return {
    hitAt5: firstIdx >= 0 && firstIdx < 5,
    rank: firstIdx >= 0 ? firstIdx + 1 : null,
    recall5: relSet.size ? hits.slice(0, 5).reduce((a, b) => a + b, 0) / relSet.size : 0,
    mrr: firstIdx < 0 ? 0 : 1 / (firstIdx + 1),
    ndcg5: ideal ? dcg / ideal : 0,
    topSources: deduped.slice(0, 5),
  };
}

function avg(values: number[]): number {
  if (values.length === 0) return 0;
  return Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(4));
}

export async function runGoldenEvaluation(split: EvalSplit = 'golden'): Promise<EvalRunResponse> {
  const corpusStats = metadataStore.getStats();
  if (corpusStats.chunk_count === 0) {
    throw new Error('No documents are indexed yet. Load the sample documents before running evaluation.');
  }

  const questions = loadEvalQuestions(split);
  const embeddingsConfigured = isEmbeddingConfigured();
  const hasVectors = corpusStats.embedded_chunk_count > 0;
  const denseEnabled = embeddingsConfigured && hasVectors;
  const denseSkippedReason = !embeddingsConfigured
    ? 'GEMINI_API_KEY is not configured on the server; BM25 ran live while dense & hybrid require embeddings.'
    : !hasVectors
      ? 'No embedded chunks found in the vector store; embed documents to include dense & hybrid metrics.'
      : undefined;

  const rows: EvalQuestionRow[] = [];

  for (const q of questions) {
    // 1. BM25 (always available locally)
    const bm25Start = performance.now();
    const bm25Matches = bm25Index.search(q.question, { topK: 20 });
    const bm25Sources = bm25Matches
      .map((m) => metadataStore.getChunk(m.chunk_id)?.source ?? '')
      .filter(Boolean);
    const bm25Ms = Number((performance.now() - bm25Start).toFixed(2));
    const bm25Metrics = computeMetrics(bm25Sources, q.relevant_sources);

    // 2. Dense & 3. Hybrid (when embeddings configured & present)
    let denseEntry: EvalQuestionRow['methods']['dense'] = {
      available: false,
      hit_at_5: false,
      rank: null,
      top_sources: [],
      recall_at_5: 0,
      mrr: 0,
      ndcg_at_5: 0,
      latency_ms: 0,
      error: denseSkippedReason,
    };
    let hybridEntry: EvalQuestionRow['methods']['hybrid'] = {
      available: false,
      hit_at_5: false,
      rank: null,
      top_sources: [],
      recall_at_5: 0,
      mrr: 0,
      ndcg_at_5: 0,
      latency_ms: 0,
      error: denseSkippedReason,
    };

    if (denseEnabled) {
      try {
        const denseRes = await runDenseSearch({
          query: q.question,
          topK: 20,
          minSimilarity: 0,
        });
        const dm = computeMetrics(
          denseRes.results.map((r) => r.source),
          q.relevant_sources,
        );
        denseEntry = {
          available: true,
          hit_at_5: dm.hitAt5,
          rank: dm.rank,
          top_sources: dm.topSources,
          recall_at_5: Number(dm.recall5.toFixed(4)),
          mrr: Number(dm.mrr.toFixed(4)),
          ndcg_at_5: Number(dm.ndcg5.toFixed(4)),
          latency_ms: denseRes.total_ms,
        };
      } catch (err) {
        denseEntry = {
          ...denseEntry,
          error: err instanceof Error ? err.message : String(err),
        };
      }

      try {
        const hybridRes = await runHybridSearch({
          query: q.question,
          candidateCount: 30,
          topK: 10,
          rerank: false,
        });
        const hm = computeMetrics(
          hybridRes.results.map((r) => r.source),
          q.relevant_sources,
        );
        hybridEntry = {
          available: true,
          hit_at_5: hm.hitAt5,
          rank: hm.rank,
          top_sources: hm.topSources,
          recall_at_5: Number(hm.recall5.toFixed(4)),
          mrr: Number(hm.mrr.toFixed(4)),
          ndcg_at_5: Number(hm.ndcg5.toFixed(4)),
          latency_ms: hybridRes.latency_ms.total,
        };
      } catch (err) {
        hybridEntry = {
          ...hybridEntry,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    rows.push({
      id: q.id,
      type: q.type,
      question: q.question,
      relevant_sources: q.relevant_sources,
      methods: {
        bm25: {
          available: true,
          hit_at_5: bm25Metrics.hitAt5,
          rank: bm25Metrics.rank,
          top_sources: bm25Metrics.topSources,
          recall_at_5: Number(bm25Metrics.recall5.toFixed(4)),
          mrr: Number(bm25Metrics.mrr.toFixed(4)),
          ndcg_at_5: Number(bm25Metrics.ndcg5.toFixed(4)),
          latency_ms: bm25Ms,
        },
        dense: denseEntry,
        hybrid: hybridEntry,
      },
    });
  }

  const methods: EvalMethod[] = ['bm25', 'dense', 'hybrid'];
  const summary: EvalMethodSummary[] = methods.map((method) => {
    const valid = rows.filter((r) => r.methods[method].available);
    const firstError = rows.find((r) => r.methods[method].error)?.methods[method].error;
    const byType = (['semantic', 'exact', 'mixed'] as const).reduce(
      (acc, type) => {
        const subset = valid.filter((r) => r.type === type);
        acc[type] = {
          queries: subset.length,
          recall_at_5: avg(subset.map((r) => r.methods[method].recall_at_5)),
          mrr: avg(subset.map((r) => r.methods[method].mrr)),
          ndcg_at_5: avg(subset.map((r) => r.methods[method].ndcg_at_5)),
        };
        return acc;
      },
      {} as EvalMethodSummary['by_type'],
    );

    return {
      method,
      available: valid.length > 0,
      error: valid.length === 0 ? firstError : undefined,
      queries: valid.length,
      recall_at_5: avg(valid.map((r) => r.methods[method].recall_at_5)),
      mrr: avg(valid.map((r) => r.methods[method].mrr)),
      ndcg_at_5: avg(valid.map((r) => r.methods[method].ndcg_at_5)),
      avg_latency_ms: Number(
        avg(valid.map((r) => r.methods[method].latency_ms)).toFixed(2),
      ),
      by_type: byType,
    };
  });

  return {
    split,
    total_questions: rows.length,
    dense_enabled: denseEnabled,
    dense_skipped_reason: denseSkippedReason,
    corpus_documents: corpusStats.document_count,
    corpus_chunks: corpusStats.chunk_count,
    summary,
    questions: rows,
    ran_at: new Date().toISOString(),
  };
}
