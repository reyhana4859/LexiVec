import type {
  AppConfig,
  CorpusStats,
  DenseSearchResponse,
  DocumentChunk,
  HealthResponse,
  GroundedQueryResponse,
  EvaluationReport,
  HybridSearchResponse,
  LogEntry,
  LogLevel,
  KeywordSearchResponse,
  RagDocument,
  SampleDocInfo,
  VectorDetail,
  VectorStoreStats,
} from './types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`Unexpected response from ${url} (${res.status})`);
    }
  }
  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data !== null && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed with status ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/api/health');
}

export async function fetchConfig(): Promise<{ config: AppConfig; raw_yaml: string }> {
  return requestJson<{ config: AppConfig; raw_yaml: string }>('/api/config');
}

export async function saveConfig(patch: {
  ingestion?: Partial<AppConfig['ingestion']>;
  retrieval?: Partial<AppConfig['retrieval']>;
  app?: { log_level?: LogLevel };
}): Promise<{ config: AppConfig; raw_yaml: string }> {
  return requestJson<{ config: AppConfig; raw_yaml: string }>('/api/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export async function fetchLogs(limit = 80, level?: LogLevel): Promise<LogEntry[]> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (level) params.set('level', level);
  const res = await requestJson<{ logs: LogEntry[] }>(`/api/logs?${params.toString()}`);
  return res.logs;
}

export async function fetchSamples(): Promise<SampleDocInfo[]> {
  const res = await requestJson<{ samples: SampleDocInfo[] }>('/api/samples');
  return res.samples;
}

export async function fetchDocuments(): Promise<{
  documents: RagDocument[];
  corpus: CorpusStats;
  vector_store: VectorStoreStats;
}> {
  return requestJson('/api/documents');
}

export async function fetchChunks(opts?: {
  docId?: string;
  q?: string;
  embeddedOnly?: boolean;
}): Promise<{ total: number; chunks: DocumentChunk[] }> {
  const params = new URLSearchParams();
  if (opts?.docId) params.set('doc_id', opts.docId);
  if (opts?.q?.trim()) params.set('q', opts.q.trim());
  if (opts?.embeddedOnly) params.set('embedded_only', 'true');
  return requestJson(`/api/chunks?${params.toString()}`);
}

export async function ingestSamples(payload: {
  ids: string[];
  auto_embed: boolean;
  chunk_size_chars?: number;
  chunk_overlap_chars?: number;
}): Promise<{
  ingested: Array<{
    document: RagDocument;
    chunk_count: number;
    embedding_status: 'embedded' | 'pending' | 'error';
    embedding_error?: string;
  }>;
  corpus: CorpusStats;
}> {
  return requestJson('/api/ingest/samples', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function uploadDocuments(
  files: File[],
  options: {
    chunkSize: number;
    chunkOverlap: number;
    preserveHeadings: boolean;
    autoEmbed: boolean;
  },
): Promise<{
  ingested: Array<{
    document: RagDocument;
    chunk_count: number;
    embedding_status: 'embedded' | 'pending' | 'error';
    embedding_error?: string;
  }>;
  errors: Array<{ filename: string; error: string }>;
  corpus: CorpusStats;
}> {
  const form = new FormData();
  for (const file of files) {
    form.append('files', file);
  }
  form.append('chunk_size_chars', String(options.chunkSize));
  form.append('chunk_overlap_chars', String(options.chunkOverlap));
  form.append('preserve_headings', String(options.preserveHeadings));
  form.append('auto_embed', String(options.autoEmbed));

  return requestJson('/api/ingest/upload', {
    method: 'POST',
    body: form,
  });
}

export async function ingestRawText(payload: {
  title: string;
  content: string;
  format: 'md' | 'txt';
  chunk_size_chars: number;
  chunk_overlap_chars: number;
  auto_embed: boolean;
}): Promise<{
  document: RagDocument;
  chunk_count: number;
  embedding_status: 'embedded' | 'pending' | 'error';
  embedding_error?: string;
  corpus: CorpusStats;
}> {
  return requestJson('/api/ingest/text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function embedPendingChunks(): Promise<{
  embedded: number;
  dim?: number | null;
  model?: string;
  corpus: CorpusStats;
}> {
  return requestJson('/api/embed/pending', { method: 'POST' });
}

export async function reembedDocument(docId: string): Promise<{
  doc_id: string;
  embedded: number;
  dim: number | null;
  model: string;
  corpus: CorpusStats;
}> {
  return requestJson(`/api/embed/${encodeURIComponent(docId)}`, { method: 'POST' });
}

export async function deleteDocument(docId: string): Promise<{
  deleted_chunks: number;
  deleted_vectors: number;
  corpus: CorpusStats;
}> {
  return requestJson(`/api/documents/${encodeURIComponent(docId)}`, { method: 'DELETE' });
}

export async function runDenseSearchApi(payload: {
  query: string;
  top_k?: number;
  min_similarity?: number;
  doc_id?: string;
}): Promise<DenseSearchResponse> {
  return requestJson('/api/search/dense', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function fetchVectorDetail(chunkId: string): Promise<VectorDetail> {
  return requestJson(`/api/vectors/${encodeURIComponent(chunkId)}`);
}

export async function runKeywordSearchApi(payload: {
  query: string; top_k?: number; doc_id?: string;
}): Promise<KeywordSearchResponse> {
  return requestJson('/api/retrieval/keyword', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function runHybridSearchApi(payload: {
  query: string; top_k?: number; candidate_count?: number; rrf_k?: number; doc_id?: string; rerank?: boolean;
}): Promise<HybridSearchResponse> {
  return requestJson('/api/retrieval/hybrid', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
}

export async function runGroundedQueryApi(payload: {
  query: string;
  doc_id?: string;
  top_k?: number;
  candidate_count?: number;
  rerank?: boolean;
}): Promise<GroundedQueryResponse> {
  return requestJson('/api/generate/grounded', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function runEvaluationApi(split: 'dev' | 'test' | 'all'): Promise<EvaluationReport> {
  return requestJson('/api/evaluation/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ split }),
  });
}
