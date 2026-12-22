export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type ActiveView = 'search' | 'sparse' | 'hybrid' | 'ask' | 'evaluation' | 'ingest' | 'foundation' | 'roadmap';

export interface LogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  module: string;
  message: string;
  meta?: Record<string, unknown>;
}

export interface AppConfig {
  app: {
    name: string;
    phase_active: number;
    log_level: LogLevel;
  };
  server: {
    port: number;
    max_upload_mb: number;
    allowed_extensions: string[];
  };
  ingestion: {
    chunk_size_chars: number;
    chunk_overlap_chars: number;
    min_chunk_chars: number;
    preserve_headings: boolean;
  };
  embeddings: {
    provider: string;
    model: string;
    batch_size: number;
    max_retries: number;
  };
  vector_store: {
    backend: string;
    similarity_metric: 'cosine';
    data_dir: string;
  };
  retrieval: {
    dense_top_k: number;
    min_similarity: number;
  };
}

export interface CorpusStats {
  document_count: number;
  chunk_count: number;
  embedded_chunk_count: number;
  pending_chunk_count: number;
  total_tokens: number;
}

export interface VectorStoreStats {
  vector_count: number;
  dimensions: number | null;
  models?: string[];
  storage_bytes: number;
  backend?: string;
  metric?: string;
}

export interface HealthResponse {
  status: string;
  app: string;
  phase_active: number;
  uptime_seconds: number;
  node_version: string;
  config_loaded: boolean;
  embeddings_ready: boolean;
  embedding_model: string;
  vector_store: VectorStoreStats;
  corpus: CorpusStats;
  timestamp: string;
}

export interface RagDocument {
  id: string;
  source_path: string;
  filename: string;
  title: string;
  mime_type: string;
  extension: string;
  byte_size: number;
  page_count?: number;
  chunk_count: number;
  embedded_count: number;
  chunk_size_used: number;
  chunk_overlap_used: number;
  uploaded_at: string;
  indexed_at?: string;
  metadata: Record<string, string | number | boolean>;
}

export interface DocumentChunk {
  id: string;
  doc_id: string;
  chunk_index: number;
  total_chunks: number;
  text: string;
  source: string;
  title: string;
  page?: number;
  section?: string;
  char_count: number;
  token_count: number;
  overlap_prefix_chars: number;
  embedded: boolean;
  embedding_model?: string;
  embedding_dim?: number;
  metadata: Record<string, string | number | boolean>;
}

export interface RetrievalResult {
  rank: number;
  chunk_id: string;
  doc_id: string;
  score_dense: number;
  text: string;
  source: string;
  title: string;
  page?: number;
  section?: string;
  chunk_index: number;
  token_count: number;
  char_count: number;
  metadata: Record<string, string | number | boolean>;
}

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

export interface KeywordSearchResult {
  rank: number; chunk_id: string; doc_id: string; score_bm25: number;
  text: string; source: string; title: string; page?: number; section?: string;
  chunk_index: number; token_count: number; char_count: number;
  metadata: Record<string, string | number | boolean>;
}
export interface KeywordSearchResponse {
  query: string; top_k: number; chunks_searched: number; search_ms: number;
  results: KeywordSearchResult[];
}

export interface SampleDocInfo {
  id: string;
  filename: string;
  title: string;
  extension: string;
  category: string;
  description: string;
  byte_size: number;
  already_ingested: boolean;
}

export interface VectorDetail {
  chunk_id: string;
  doc_id: string;
  model: string;
  dim: number;
  norm: number;
  min_value: number;
  max_value: number;
  updated_at: string;
  preview: number[];
}

export interface HybridSearchResult {
  rank: number; chunk_id: string; doc_id: string; text: string; source: string; title: string;
  page?: number; section?: string; chunk_index: number; token_count: number; char_count: number;
  metadata: Record<string, string | number | boolean>;
  score_dense: number | null; score_bm25: number | null; score_fusion: number; score_rerank: number | null;
}
export interface HybridSearchResponse {
  query: string; top_k: number; candidate_count: number; rrf_k: number;
  reranker: { enabled: boolean; model: string; used: boolean; fallback: boolean };
  latency_ms: { dense: number; bm25: number; rerank: number; total: number };
  results: HybridSearchResult[];
}

export interface VerifiedCitation {
  chunk_id: string;
  source: string;
  page: number | null;
  quote: string;
}
export interface RejectedCitation {
  chunk_id: string;
  quote: string;
  reason: string;
  claim: string;
}
export interface GroundedClaim {
  text: string;
  citations: VerifiedCitation[];
}
export interface GroundedQueryResponse {
  query: string;
  retrieval: HybridSearchResponse;
  answer: string;
  insufficient_context: boolean;
  claims: GroundedClaim[];
  citations: VerifiedCitation[];
  rejected_citations: RejectedCitation[];
}

export interface EvaluationMetrics {
  queries: number;
  recall_at_5: number;
  mrr: number;
  ndcg_at_5: number;
  avg_latency_ms: number;
  reranker_fallbacks: number;
}
export interface EvaluationReport {
  split: string;
  total_questions: number;
  overall: Record<string, EvaluationMetrics>;
  by_query_type: Record<string, Record<string, EvaluationMetrics>>;
  completed_at: string;
}
