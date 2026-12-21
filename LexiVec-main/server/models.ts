export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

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
    hybrid_candidate_count: number;
    hybrid_top_k: number;
    rrf_k: number;
    reranker_enabled: boolean;
    reranker_model: string;
  };
}

export interface ExtractedSection {
  text: string;
  page?: number;
  section?: string;
}

export interface LoadedDocument {
  title: string;
  filename: string;
  mime_type: string;
  extension: string;
  byte_size: number;
  page_count?: number;
  sections: ExtractedSection[];
  metadata: Record<string, string | number | boolean>;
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

export interface VectorRecord {
  chunk_id: string;
  doc_id: string;
  model: string;
  dim: number;
  norm: number;
  values: number[];
  updated_at: string;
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
