import { useEffect, useState } from 'react';
import { Loader2, RefreshCw, Save } from 'lucide-react';
import { fetchHealth, fetchLogs, saveConfig } from '../api';
import type { AppConfig, HealthResponse, LogEntry, LogLevel } from '../types';

interface FoundationViewProps {
  config: AppConfig | null;
  rawYaml: string;
  health: HealthResponse | null;
  onConfigUpdated: (config: AppConfig, rawYaml: string) => void;
  onHealthUpdated: (health: HealthResponse) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

const PROJECT_MODULES = [
  { path: 'config/settings.yaml', desc: 'YAML config for chunking, embeddings, vector store, and retrieval' },
  { path: 'server/config.ts', desc: 'Typed config loader with env overrides and safe YAML persistence' },
  { path: 'server/logger.ts', desc: 'Structured logger with level filtering and recent ring buffer' },
  { path: 'server/models.ts', desc: 'Shared schemas (Document, Chunk, VectorRecord, RetrievalResult)' },
  { path: 'server/ingestion/loaders.ts', desc: 'PDF (unpdf), Markdown heading, and TXT section extractors' },
  { path: 'server/ingestion/chunker.ts', desc: 'Recursive semantic-aware chunker with overlap and metadata' },
  { path: 'server/ingestion/embedder.ts', desc: 'Server-side Gemini embedding client with retry backoff' },
  { path: 'server/store/metadata_store.ts', desc: 'Atomic JSON persistence for documents and chunks' },
  { path: 'server/store/vector_store.ts', desc: 'Persistent cosine similarity vector index' },
  { path: 'server/retrieval/dense.ts', desc: 'Dense semantic retrieval pipeline (embed query → cosine top-k)' },
];

export function FoundationView({
  config,
  rawYaml,
  health,
  onConfigUpdated,
  onHealthUpdated,
  onNotify,
}: FoundationViewProps) {
  const [pinging, setPinging] = useState(false);
  const [lastPingMs, setLastPingMs] = useState<number | null>(null);

  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logLevelFilter, setLogLevelFilter] = useState<LogLevel | ''>('');
  const [loadingLogs, setLoadingLogs] = useState(false);

  const [chunkSize, setChunkSize] = useState(config?.ingestion.chunk_size_chars ?? 900);
  const [chunkOverlap, setChunkOverlap] = useState(config?.ingestion.chunk_overlap_chars ?? 150);
  const [preserveHeadings, setPreserveHeadings] = useState(
    config?.ingestion.preserve_headings ?? true,
  );
  const [denseTopK, setDenseTopK] = useState(config?.retrieval.dense_top_k ?? 6);
  const [minSimilarity, setMinSimilarity] = useState(config?.retrieval.min_similarity ?? 0.25);
  const [appLogLevel, setAppLogLevel] = useState<LogLevel>(config?.app.log_level ?? 'info');
  const [savingConfig, setSavingConfig] = useState(false);

  useEffect(() => {
    if (!config) return;
    setChunkSize(config.ingestion.chunk_size_chars);
    setChunkOverlap(config.ingestion.chunk_overlap_chars);
    setPreserveHeadings(config.ingestion.preserve_headings);
    setDenseTopK(config.retrieval.dense_top_k);
    setMinSimilarity(config.retrieval.min_similarity);
    setAppLogLevel(config.app.log_level);
  }, [config]);

  const loadLogs = async (level: LogLevel | '' = logLevelFilter) => {
    setLoadingLogs(true);
    try {
      const entries = await fetchLogs(80, level || undefined);
      setLogs(entries);
    } catch {
      // ignore transient error
    } finally {
      setLoadingLogs(false);
    }
  };

  useEffect(() => {
    void loadLogs(logLevelFilter);
  }, [logLevelFilter]);

  const handlePingHealth = async () => {
    setPinging(true);
    const t0 = performance.now();
    try {
      const data = await fetchHealth();
      setLastPingMs(Math.round(performance.now() - t0));
      onHealthUpdated(data);
      await loadLogs();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Health check failed.', 'error');
    } finally {
      setPinging(false);
    }
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      const res = await saveConfig({
        ingestion: {
          chunk_size_chars: chunkSize,
          chunk_overlap_chars: chunkOverlap,
          preserve_headings: preserveHeadings,
        },
        retrieval: {
          dense_top_k: denseTopK,
          min_similarity: minSimilarity,
        },
        app: {
          log_level: appLogLevel,
        },
      });
      onConfigUpdated(res.config, res.raw_yaml);
      await loadLogs();
      onNotify('Saved defaults to config/settings.yaml.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update config.', 'error');
    } finally {
      setSavingConfig(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="space-y-1.5">
        <h1 className="font-display text-[28px] sm:text-[32px] font-semibold tracking-tight text-[#0F172A] leading-tight">
          Foundation &amp; configuration
        </h1>
        <p className="text-[15px] text-slate-600 max-w-2xl leading-relaxed">
          Verify the Phase 0 checkpoint: server health endpoint, YAML configuration system,
          structured logging, and modular project layout.
        </p>
      </div>

      {/* Health Check Card */}
      <section className="rounded-lg border border-[#E4E7EC] bg-white p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#0F172A]">
              Health endpoint
            </h2>
            <p className="text-xs font-mono text-slate-500 mt-0.5">
              GET /api/health · GET /health
              {lastPingMs !== null ? ` · responded in ${lastPingMs} ms` : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={pinging}
            onClick={() => void handlePingHealth()}
            className="h-9 px-3.5 inline-flex items-center gap-2 rounded-md border border-[#D0D5DD] bg-white text-xs font-medium text-[#0F172A] hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {pinging ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Ping /health
          </button>
        </div>

        <pre className="rounded-md bg-slate-50 border border-[#E4E7EC] p-4 font-mono text-xs text-slate-800 overflow-x-auto leading-relaxed">
          {health ? JSON.stringify(health, null, 2) : 'Loading health payload...'}
        </pre>
      </section>

      {/* YAML Config Editor + Preview */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <form
          onSubmit={(e) => void handleSaveConfig(e)}
          className="rounded-lg border border-[#E4E7EC] bg-white p-5 sm:p-6 space-y-5"
        >
          <h2 className="font-display text-lg font-semibold text-[#0F172A]">
            Pipeline defaults
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <label className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-600">Chunk size (chars)</span>
              <input
                type="number"
                min={200}
                max={4000}
                value={chunkSize}
                onChange={(e) => setChunkSize(Number(e.target.value))}
                className="w-full h-10 rounded-md border border-[#D0D5DD] px-3 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#0F766E] focus:outline-none"
              />
            </label>
            <label className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-600">Chunk overlap (chars)</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, chunkSize - 1)}
                value={chunkOverlap}
                onChange={(e) => setChunkOverlap(Number(e.target.value))}
                className="w-full h-10 rounded-md border border-[#D0D5DD] px-3 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#0F766E] focus:outline-none"
              />
            </label>
            <label className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-600">Dense top-k</span>
              <input
                type="number"
                min={1}
                max={25}
                value={denseTopK}
                onChange={(e) => setDenseTopK(Number(e.target.value))}
                className="w-full h-10 rounded-md border border-[#D0D5DD] px-3 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#0F766E] focus:outline-none"
              />
            </label>
            <label className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-600">Min similarity</span>
              <input
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={minSimilarity}
                onChange={(e) => setMinSimilarity(Number(e.target.value))}
                className="w-full h-10 rounded-md border border-[#D0D5DD] px-3 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#0F766E] focus:outline-none"
              />
            </label>
            <label className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-600">Log level</span>
              <select
                value={appLogLevel}
                onChange={(e) => setAppLogLevel(e.target.value as LogLevel)}
                className="w-full h-10 rounded-md border border-[#D0D5DD] bg-white px-3 text-sm text-[#0F172A] focus:border-[#0F766E] focus:outline-none"
              >
                <option value="debug">debug</option>
                <option value="info">info</option>
                <option value="warn">warn</option>
                <option value="error">error</option>
              </select>
            </label>
            <label className="flex items-center gap-2 pt-5 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={preserveHeadings}
                onChange={(e) => setPreserveHeadings(e.target.checked)}
                className="accent-[#0F766E]"
              />
              Preserve Markdown headings
            </label>
          </div>

          <div className="pt-1 flex justify-end">
            <button
              type="submit"
              disabled={savingConfig}
              className="h-10 px-4 inline-flex items-center gap-2 rounded-md bg-[#0F766E] text-sm font-medium text-white hover:bg-[#115E59] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {savingConfig ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Save settings.yaml
            </button>
          </div>
        </form>

        <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 sm:p-6 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-[#0F172A]">
              config/settings.yaml
            </h2>
            <span className="text-xs font-mono text-slate-500">active file</span>
          </div>
          <pre className="rounded-md bg-slate-50 border border-[#E4E7EC] p-4 font-mono text-xs text-slate-800 overflow-x-auto leading-relaxed max-h-[320px] overflow-y-auto">
            {rawYaml || '# Loading settings.yaml...'}
          </pre>
        </div>
      </section>

      {/* Structured Logs */}
      <section className="rounded-lg border border-[#E4E7EC] bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[#E4E7EC]">
          <h2 className="font-display text-lg font-semibold text-[#0F172A]">
            Structured server logs
          </h2>
          <div className="flex items-center gap-2">
            <select
              value={logLevelFilter}
              onChange={(e) => setLogLevelFilter(e.target.value as LogLevel | '')}
              className="h-8 rounded border border-[#D0D5DD] bg-white px-2 text-xs text-[#0F172A]"
            >
              <option value="">All levels</option>
              <option value="info">info</option>
              <option value="warn">warn</option>
              <option value="error">error</option>
              <option value="debug">debug</option>
            </select>
            <button
              type="button"
              disabled={loadingLogs}
              onClick={() => void loadLogs()}
              className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded border border-[#D0D5DD] bg-white text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${loadingLogs ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>
        <div className="divide-y divide-[#E4E7EC] max-h-[340px] overflow-y-auto font-mono text-xs">
          {logs.length === 0 ? (
            <div className="p-6 text-slate-500 font-sans text-sm">No log entries yet.</div>
          ) : (
            logs.map((entry) => (
              <div
                key={entry.id}
                className="px-5 py-2.5 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3"
              >
                <span className="text-slate-400 shrink-0 tabular-nums">
                  {entry.timestamp.slice(11, 19)}
                </span>
                <span
                  className={`uppercase w-11 shrink-0 font-medium ${
                    entry.level === 'error'
                      ? 'text-red-700'
                      : entry.level === 'warn'
                        ? 'text-amber-700'
                        : 'text-[#0F766E]'
                  }`}
                >
                  {entry.level}
                </span>
                <span className="text-slate-500 shrink-0">{entry.module}</span>
                <span className="text-slate-800 break-words flex-1">
                  {entry.message}
                  {entry.meta ? (
                    <span className="text-slate-400 ml-2">{JSON.stringify(entry.meta)}</span>
                  ) : null}
                </span>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Module Layout */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-[#0F172A]">
          Implemented modules (Phases 0–2)
        </h2>
        <div className="rounded-lg border border-[#E4E7EC] bg-white divide-y divide-[#E4E7EC]">
          {PROJECT_MODULES.map((mod) => (
            <div
              key={mod.path}
              className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-sm"
            >
              <span className="font-mono text-xs text-[#0F172A] shrink-0">{mod.path}</span>
              <span className="text-xs text-slate-600 sm:text-right">{mod.desc}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
