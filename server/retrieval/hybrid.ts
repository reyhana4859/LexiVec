import { getConfig } from '../config.ts';
import { createLogger } from '../logger.ts';
import type { DocumentChunk } from '../models.ts';
import { runDenseSearch } from './dense.ts';
import { bm25Index } from './bm25.ts';
import { metadataStore } from '../store/metadata_store.ts';
import { rerankCandidates } from './reranker.ts';

const log = createLogger('hybrid_retrieval');

export function reciprocalRankFusion(denseIds: string[], bm25Ids: string[], k = 60): Map<string, number> {
  const scores = new Map<string, number>();
  denseIds.forEach((id, index) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + index + 1)));
  bm25Ids.forEach((id, index) => scores.set(id, (scores.get(id) ?? 0) + 1 / (k + index + 1)));
  return scores;
}

export interface HybridResult {
  rank: number;
  chunk_id: string;
  doc_id: string;
  text: string;
  source: string;
  title: string;
  page?: number;
  section?: string;
  chunk_index: number;
  token_count: number;
  char_count: number;
  metadata: Record<string, string | number | boolean>;
  score_dense: number | null;
  score_bm25: number | null;
  score_fusion: number;
  score_rerank: number | null;
}
export interface HybridResponse {
  query: string;
  top_k: number;
  candidate_count: number;
  rrf_k: number;
  reranker: { enabled: boolean; model: string; used: boolean; fallback: boolean };
  latency_ms: { dense: number; bm25: number; rerank: number; total: number };
  results: HybridResult[];
}

export async function runHybridSearch(params: {
  query: string; topK?: number; candidateCount?: number; rrfK?: number; docId?: string;
  rerank?: boolean; rerankerModel?: string;
}): Promise<HybridResponse> {
  const query = params.query.trim();
  if (!query) throw new Error('Query cannot be empty');
  if (query.length > 2000) throw new Error('Query must be 2000 characters or fewer');
  const cfg = getConfig().retrieval;
  const candidateCount = Math.max(1, Math.min(50, Math.round(params.candidateCount ?? cfg.hybrid_candidate_count)));
  const topK = Math.max(1, Math.min(25, Math.round(params.topK ?? cfg.hybrid_top_k)));
  const rrfK = Math.max(1, Math.min(200, Math.round(params.rrfK ?? cfg.rrf_k)));
  const rerankEnabled = params.rerank ?? cfg.reranker_enabled;
  const model = params.rerankerModel?.trim() || cfg.reranker_model;
  const totalStart = performance.now();

  const [dense, bm25Outcome] = await Promise.all([
    runDenseSearch({ query, topK: Math.min(25, candidateCount), minSimilarity: 0, docId: params.docId }),
    Promise.resolve().then(() => {
      const started = performance.now();
      const results = bm25Index.search(query, { topK: candidateCount, docId: params.docId });
      return { results, elapsed: Number((performance.now() - started).toFixed(2)) };
    }),
  ]);
  const bm25 = bm25Outcome.results;
  const denseRank = new Map(dense.results.map((r, i) => [r.chunk_id, { rank: i + 1, score: r.score_dense }]));
  const sparseRank = new Map(bm25.map((r, i) => [r.chunk_id, { rank: i + 1, score: r.score }]));
  const fusionScores = reciprocalRankFusion(dense.results.map((r) => r.chunk_id), bm25.map((r) => r.chunk_id), rrfK);
  const ids = new Set([...denseRank.keys(), ...sparseRank.keys()]);
  const candidates = Array.from(ids).map((id) => {
    const d = denseRank.get(id); const b = sparseRank.get(id);
    const chunk = metadataStore.getChunk(id);
    if (!chunk) return null;
    const fusion = fusionScores.get(id) ?? 0;
    return { chunk, dense: d?.score ?? null, bm25: b?.score ?? null, fusion };
  }).filter((v): v is { chunk: DocumentChunk; dense: number | null; bm25: number | null; fusion: number } => v !== null)
    .sort((a, b) => b.fusion - a.fusion);
  const rerankStart = performance.now();
  let rerankUsed = false; let fallback = false;
  let ordered = candidates;
  let rerankScores = new Map<string, number>();
  if (rerankEnabled && candidates.length) {
    try {
      const ranked = await rerankCandidates(query, candidates.map((c) => ({ chunk_id: c.chunk.id, text: c.chunk.text })), model);
      rerankScores = new Map(ranked.map((r) => [r.chunk_id, r.score]));
      const scoreMap = rerankScores;
      ordered = [...candidates].sort((a, b) => (scoreMap.get(b.chunk.id) ?? -Infinity) - (scoreMap.get(a.chunk.id) ?? -Infinity));
      rerankUsed = true;
    } catch (error) {
      fallback = true;
      log.warn('Cross-encoder reranking failed; falling back to RRF order', { error: error instanceof Error ? error.message : String(error), model });
    }
  }
  const rerankMs = Number((performance.now() - rerankStart).toFixed(2));
  const results = ordered.slice(0, topK).map((item, index) => ({
    rank: index + 1, chunk_id: item.chunk.id, doc_id: item.chunk.doc_id, text: item.chunk.text,
    source: item.chunk.source, title: item.chunk.title, page: item.chunk.page, section: item.chunk.section,
    chunk_index: item.chunk.chunk_index, token_count: item.chunk.token_count, char_count: item.chunk.char_count,
    metadata: item.chunk.metadata, score_dense: item.dense, score_bm25: item.bm25,
    score_fusion: Number(item.fusion.toFixed(8)), score_rerank: rerankScores.get(item.chunk.id) ?? null,
  }));
  const totalMs = Number((performance.now() - totalStart).toFixed(2));
  return {
    query, top_k: topK, candidate_count: candidates.length, rrf_k: rrfK,
    reranker: { enabled: rerankEnabled, model, used: rerankUsed, fallback },
    latency_ms: { dense: dense.total_ms, bm25: bm25Outcome.elapsed, rerank: rerankMs, total: totalMs },
    results,
  };
}
