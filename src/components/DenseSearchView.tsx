import { useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Loader2,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { fetchVectorDetail, runDenseSearchApi } from '../api';
import type {
  AppConfig,
  DenseSearchResponse,
  RagDocument,
  VectorDetail,
  VectorStoreStats,
} from '../types';

interface DenseSearchViewProps {
  config: AppConfig | null;
  documents: RagDocument[];
  vectorStore: VectorStoreStats;
  embeddingsReady: boolean;
  onGoIngest: () => void;
  onLoadSamplesQuick: () => Promise<void>;
  loadingSamples: boolean;
}

const SUGGESTED_QUERIES = [
  'How do we prevent a thundering herd when database connections are full?',
  'When do we have to report a customer data breach to regulators?',
  'What should a client do after receiving ERR-5034 instead of declining the charge?',
  'How quickly must the on-call engineer acknowledge a critical outage?',
];

export function DenseSearchView({
  config,
  documents,
  vectorStore,
  embeddingsReady,
  onGoIngest,
  onLoadSamplesQuick,
  loadingSamples,
}: DenseSearchViewProps) {
  const [query, setQuery] = useState('');
  const [topK, setTopK] = useState(config?.retrieval.dense_top_k ?? 6);
  const [minSimilarity, setMinSimilarity] = useState(config?.retrieval.min_similarity ?? 0.25);
  const [docFilter, setDocFilter] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<DenseSearchResponse | null>(null);
  const [history, setHistory] = useState<
    Array<{ query: string; topScore: number; hits: number; totalMs: number }>
  >([]);

  const [expandedVectorId, setExpandedVectorId] = useState<string | null>(null);
  const [vectorDetails, setVectorDetails] = useState<Record<string, VectorDetail>>({});
  const [loadingVectorId, setLoadingVectorId] = useState<string | null>(null);

  const executeSearch = async (overrideQuery?: string) => {
    const q = (overrideQuery ?? query).trim();
    if (!q) {
      setError('Enter a natural language question to search the vector index.');
      return;
    }
    if (overrideQuery !== undefined) {
      setQuery(overrideQuery);
    }

    setSearching(true);
    setError(null);
    setExpandedVectorId(null);

    try {
      const data = await runDenseSearchApi({
        query: q,
        top_k: topK,
        min_similarity: minSimilarity,
        doc_id: docFilter || undefined,
      });
      setResponse(data);
      setHistory((prev) => {
        const filtered = prev.filter((item) => item.query.toLowerCase() !== q.toLowerCase());
        return [
          {
            query: q,
            topScore: data.results[0]?.score_dense ?? 0,
            hits: data.results.length,
            totalMs: data.total_ms,
          },
          ...filtered,
        ].slice(0, 6);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dense retrieval request failed.');
    } finally {
      setSearching(false);
    }
  };

  const toggleVectorInspector = async (chunkId: string) => {
    if (expandedVectorId === chunkId) {
      setExpandedVectorId(null);
      return;
    }
    setExpandedVectorId(chunkId);
    if (vectorDetails[chunkId]) return;

    setLoadingVectorId(chunkId);
    try {
      const detail = await fetchVectorDetail(chunkId);
      setVectorDetails((prev) => ({ ...prev, [chunkId]: detail }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load vector details.');
    } finally {
      setLoadingVectorId(null);
    }
  };

  const hasVectors = vectorStore.vector_count > 0;

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-[28px] sm:text-[32px] font-semibold tracking-tight text-[#0F172A] leading-tight">
          Dense vector retrieval
        </h1>
        <p className="text-[15px] text-slate-600 max-w-2xl leading-relaxed">
          Query your indexed document chunks with natural language. Each query is embedded with{' '}
          <span className="font-mono text-[13px] text-[#0F172A]">
            {config?.embeddings.model ?? 'gemini-embedding-2'}
          </span>{' '}
          and ranked by cosine similarity against stored chunk vectors.
        </p>
      </div>

      {!embeddingsReady && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-900">
          Server embedding key is not configured yet. Document ingestion and chunk inspection in Phase 1
          work right away; add <span className="font-mono">GEMINI_API_KEY</span> in Settings &gt;
          Secrets to generate embeddings and run dense search.
        </div>
      )}

      {/* Search Surface */}
      <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 sm:p-6 space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeSearch();
          }}
          className="flex flex-col sm:flex-row gap-3"
        >
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ask a natural language question over your indexed docs..."
              className="w-full h-11 rounded-md border border-[#D0D5DD] bg-white pl-10 pr-4 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/15"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className={`h-11 px-3.5 inline-flex items-center gap-2 rounded-md border text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showFilters
                  ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]'
                  : 'border-[#D0D5DD] bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
              Parameters
            </button>
            <button
              type="submit"
              disabled={searching || !hasVectors}
              className="h-11 px-5 inline-flex items-center justify-center gap-2 rounded-md bg-[#0F766E] text-sm font-medium text-white transition-colors hover:bg-[#115E59] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
            >
              {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {searching ? 'Searching' : 'Run Search'}
            </button>
          </div>
        </form>

        {showFilters && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-4 border-t border-[#E4E7EC]">
            <label className="space-y-1.5 text-sm">
              <div className="flex items-center justify-between text-slate-700">
                <span className="font-medium">Top-k results</span>
                <span className="font-mono text-xs text-[#0F172A] tabular-nums">{topK}</span>
              </div>
              <input
                type="range"
                min={1}
                max={15}
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
                className="w-full accent-[#0F766E]"
              />
            </label>

            <label className="space-y-1.5 text-sm">
              <div className="flex items-center justify-between text-slate-700">
                <span className="font-medium">Minimum similarity</span>
                <span className="font-mono text-xs text-[#0F172A] tabular-nums">
                  {minSimilarity.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={0.9}
                step={0.05}
                value={minSimilarity}
                onChange={(e) => setMinSimilarity(Number(e.target.value))}
                className="w-full accent-[#0F766E]"
              />
            </label>

            <label className="space-y-1.5 text-sm">
              <span className="block font-medium text-slate-700">Scope to document</span>
              <select
                value={docFilter}
                onChange={(e) => setDocFilter(e.target.value)}
                className="w-full h-9 rounded-md border border-[#D0D5DD] bg-white px-2.5 text-sm text-[#0F172A] focus:border-[#0F766E] focus:outline-none"
              >
                <option value="">All indexed documents ({documents.length})</option>
                {documents.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.filename} ({doc.embedded_count} vec)
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs text-slate-500">
          <span className="font-medium text-slate-600">Try a question:</span>
          {SUGGESTED_QUERIES.map((sample) => (
            <button
              key={sample}
              type="button"
              disabled={!hasVectors || searching}
              onClick={() => void executeSearch(sample)}
              className="text-left text-slate-600 underline decoration-slate-300 underline-offset-4 hover:text-[#0F766E] hover:decoration-[#0F766E] transition-colors disabled:opacity-45 disabled:no-underline cursor-pointer"
            >
              {sample.length > 56 ? `${sample.slice(0, 56)}…` : sample}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      {/* Empty Corpus State */}
      {!hasVectors && !response && (
        <div className="rounded-lg border border-[#E4E7EC] bg-white p-8 sm:p-10 text-center space-y-4">
          <h2 className="font-display text-xl font-semibold text-[#0F172A]">
            No embedded vectors indexed yet
          </h2>
          <p className="text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
            Ingest documents in Phase 1 (PDF, Markdown, or TXT) to split them into metadata-rich
            chunks and generate dense embeddings for semantic retrieval.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              disabled={loadingSamples}
              onClick={() => void onLoadSamplesQuick()}
              className="px-4 py-2.5 inline-flex items-center gap-2 rounded-md bg-[#0F766E] text-sm font-medium text-white hover:bg-[#115E59] transition-colors disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {loadingSamples ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Load &amp; Embed 3 Sample Docs
            </button>
            <button
              type="button"
              onClick={onGoIngest}
              className="px-4 py-2.5 inline-flex items-center gap-1.5 rounded-md border border-[#D0D5DD] bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              Upload Your Own Files
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Search Results */}
      {response && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#E4E7EC] pb-3">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
              <h2 className="font-display text-lg font-semibold text-[#0F172A]">
                {response.results.length} retrieved {response.results.length === 1 ? 'chunk' : 'chunks'}
              </h2>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {response.vectors_searched} vectors searched
              </span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {response.query_dim}d
              </span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                embed {response.embed_ms} ms / cosine {response.search_ms} ms
              </span>
            </div>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              threshold ≥ {response.min_similarity.toFixed(2)}
            </span>
          </div>

          {response.results.length === 0 ? (
            <div className="rounded-lg border border-[#E4E7EC] bg-white p-8 text-center space-y-2">
              <p className="text-sm font-medium text-[#0F172A]">
                No chunks met the minimum similarity threshold of {response.min_similarity.toFixed(2)}.
              </p>
              <p className="text-xs text-slate-500">
                Try lowering the minimum similarity slider under Parameters or rephrasing your query.
              </p>
            </div>
          ) : (
            <div className="rounded-lg border border-[#E4E7EC] bg-white divide-y divide-[#E4E7EC]">
              {response.results.map((item) => {
                const pct = Math.max(0, Math.min(100, Math.round(item.score_dense * 100)));
                const isExpanded = expandedVectorId === item.chunk_id;
                const detail = vectorDetails[item.chunk_id];
                const isLoadingVec = loadingVectorId === item.chunk_id;

                return (
                  <article key={item.chunk_id} className="p-5 sm:p-6 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                          <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                            #{item.rank}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-800">{item.source}</span>
                          {item.page !== undefined ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">page {item.page}</span>
                            </>
                          ) : null}
                          {item.section ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate max-w-[260px]">{item.section}</span>
                            </>
                          ) : null}
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            chunk {item.chunk_index} ({item.token_count} tok)
                          </span>
                        </div>
                        <h3 className="text-[15px] font-semibold text-[#0F172A] leading-snug">
                          {item.title}
                        </h3>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="w-24 hidden sm:block">
                          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#0F766E] transition-all duration-300"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono text-sm font-semibold text-[#0F766E] tabular-nums">
                            {item.score_dense.toFixed(4)}
                          </div>
                          <div className="text-[11px] text-slate-500">cosine</div>
                        </div>
                      </div>
                    </div>

                    <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                      {item.text}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className="font-mono text-[11px] text-slate-400">
                        {item.chunk_id}
                      </span>
                      <button
                        type="button"
                        onClick={() => void toggleVectorInspector(item.chunk_id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-[#0F766E] transition-colors cursor-pointer"
                      >
                        Inspect vector
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="mt-2 pt-4 border-t border-[#E4E7EC] space-y-3 text-xs">
                        {isLoadingVec ? (
                          <div className="flex items-center gap-2 text-slate-500">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Loading embedding preview...
                          </div>
                        ) : detail ? (
                          <>
                            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-slate-600">
                              <span>
                                Model:{' '}
                                <span className="font-mono text-[#0F172A]">{detail.model}</span>
                              </span>
                              <span>
                                Dimensions:{' '}
                                <span className="font-mono text-[#0F172A] tabular-nums">
                                  {detail.dim}
                                </span>
                              </span>
                              <span>
                                L2 norm:{' '}
                                <span className="font-mono text-[#0F172A] tabular-nums">
                                  {detail.norm}
                                </span>
                              </span>
                              <span>
                                Range:{' '}
                                <span className="font-mono text-[#0F172A] tabular-nums">
                                  [{detail.min_value}, {detail.max_value}]
                                </span>
                              </span>
                            </div>

                            <div className="space-y-1.5">
                              <div className="text-[11px] text-slate-500">
                                First 24 dimensions (normalized bar magnitude)
                              </div>
                              <div className="flex items-center gap-1 h-10 bg-slate-50 rounded px-2 border border-[#E4E7EC]">
                                {detail.preview.map((val, idx) => {
                                  const maxAbs = Math.max(
                                    0.01,
                                    ...detail.preview.map((v) => Math.abs(v)),
                                  );
                                  const hPct = Math.max(10, Math.round((Math.abs(val) / maxAbs) * 100));
                                  return (
                                    <div
                                      key={idx}
                                      className="flex-1 h-full flex items-center justify-center"
                                      title={`d[${idx}] = ${val}`}
                                    >
                                      <div
                                        className={`w-full rounded-[1px] ${
                                          val >= 0 ? 'bg-[#0F766E]' : 'bg-slate-400'
                                        }`}
                                        style={{ height: `${hPct}%` }}
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                              <div className="font-mono text-[11px] text-slate-500 overflow-x-auto whitespace-nowrap py-1">
                                [{detail.preview.slice(0, 10).join(', ')}, …]
                              </div>
                            </div>
                          </>
                        ) : null}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Recent Query History */}
      {history.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-xs font-medium text-slate-500">Recent queries</h3>
          <div className="rounded-lg border border-[#E4E7EC] bg-white divide-y divide-[#E4E7EC]">
            {history.map((item) => (
              <button
                key={item.query}
                type="button"
                onClick={() => void executeSearch(item.query)}
                className="w-full px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left text-sm hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <span className="text-slate-700 truncate max-w-2xl">{item.query}</span>
                <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                  {item.hits} hits · top {item.topScore.toFixed(3)} · {item.totalMs} ms
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
