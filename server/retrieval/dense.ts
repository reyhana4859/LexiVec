import { getConfig } from '../config.ts';
import { embedSingleText } from '../ingestion/embedder.ts';
import { createLogger } from '../logger.ts';
import type { RetrievalResult } from '../models.ts';
import { metadataStore } from '../store/metadata_store.ts';
import { vectorStore } from '../store/vector_store.ts';

const log = createLogger('dense_retrieval');

export interface DenseSearchResponse {
  query: string;
  model: string;
  top_k: number;
  min_similarity: number;
  query_dim: number;
  vectors_searched: number;
  embed_ms: number;
  search_ms: number;
  total_ms: number;
  results: RetrievalResult[];
}

export async function runDenseSearch(params: {
  query: string;
  topK?: number;
  minSimilarity?: number;
  docId?: string;
  maxTopK?: number;
}): Promise<DenseSearchResponse> {
  const cfg = getConfig();
  const query = params.query.trim();
  if (!query) {
    throw new Error('Query cannot be empty');
  }
  if (query.length > 2000) {
    throw new Error('Query must be 2000 characters or fewer');
  }

  const topK = Math.max(1, Math.min(params.maxTopK ?? 25, Math.round(params.topK ?? cfg.retrieval.dense_top_k)));
  const minSimilarity = Math.max(
    0,
    Math.min(1, Number(params.minSimilarity ?? cfg.retrieval.min_similarity)),
  );

  const vectorStats = vectorStore.getStats();
  if (vectorStats.vector_count === 0) {
    return {
      query,
      model: cfg.embeddings.model,
      top_k: topK,
      min_similarity: minSimilarity,
      query_dim: 0,
      vectors_searched: 0,
      embed_ms: 0,
      search_ms: 0,
      total_ms: 0,
      results: [],
    };
  }

  const t0 = performance.now();
  const embeddedQuery = await embedSingleText(query);
  const t1 = performance.now();

  const matches = vectorStore.search(embeddedQuery.values, embeddedQuery.norm, {
    topK,
    minSimilarity,
    docId: params.docId,
  });
  const t2 = performance.now();

  const results: RetrievalResult[] = [];
  matches.forEach((match) => {
    const chunk = metadataStore.getChunk(match.chunk_id);
    if (!chunk) return;
    results.push({
      rank: results.length + 1,
      chunk_id: chunk.id,
      doc_id: chunk.doc_id,
      score_dense: Number(match.score.toFixed(4)),
      text: chunk.text,
      source: chunk.source,
      title: chunk.title,
      page: chunk.page,
      section: chunk.section,
      chunk_index: chunk.chunk_index,
      token_count: chunk.token_count,
      char_count: chunk.char_count,
      metadata: chunk.metadata,
    });
  });

  const embedMs = Math.round(t1 - t0);
  const searchMs = Number((t2 - t1).toFixed(2));
  const totalMs = Math.round(t2 - t0);

  log.info('Executed dense vector search', {
    query_preview: query.slice(0, 64),
    vectors_searched: vectorStats.vector_count,
    hits: results.length,
    top_score: results[0]?.score_dense ?? 0,
    embed_ms: embedMs,
    search_ms: searchMs,
  });

  return {
    query,
    model: embeddedQuery.model,
    top_k: topK,
    min_similarity: minSimilarity,
    query_dim: embeddedQuery.dim,
    vectors_searched: vectorStats.vector_count,
    embed_ms: embedMs,
    search_ms: searchMs,
    total_ms: totalMs,
    results,
  };
}
