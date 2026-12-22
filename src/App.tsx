import { useCallback, useEffect, useState } from 'react';
import { Menu, Upload } from 'lucide-react';
import { fetchConfig, fetchDocuments, fetchHealth, ingestSamples } from './api';
import { DenseSearchView } from './components/DenseSearchView';
import { SparseSearchView } from './components/SparseSearchView';
import { HybridSearchView } from './components/HybridSearchView';
import { AskView } from './components/AskView';
import { EvaluationView } from './components/EvaluationView';
import { FoundationView } from './components/FoundationView';
import { IngestChunksView } from './components/IngestChunksView';
import { RoadmapView } from './components/RoadmapView';
import { Sidebar } from './components/Sidebar';
import type {
  ActiveView,
  AppConfig,
  CorpusStats,
  HealthResponse,
  RagDocument,
  VectorStoreStats,
} from './types';

const EMPTY_CORPUS: CorpusStats = {
  document_count: 0,
  chunk_count: 0,
  embedded_chunk_count: 0,
  pending_chunk_count: 0,
  total_tokens: 0,
};

const EMPTY_VECTORS: VectorStoreStats = {
  vector_count: 0,
  dimensions: null,
  storage_bytes: 0,
};

const BREADCRUMBS: Record<ActiveView, { phase: string; label: string }> = {
  search: { phase: 'Phase 2', label: 'Dense Retrieval' },
  sparse: { phase: 'Phase 3', label: 'Sparse Retrieval (BM25)' },
  hybrid: { phase: 'Phase 4', label: 'Hybrid Search & Reranking' },
  ask: { phase: 'Phase 5', label: 'Grounded Q&A' },
  evaluation: { phase: 'Phase 6', label: 'Evaluation Dashboard' },
  ingest: { phase: 'Phase 1', label: 'Ingestion & Chunking' },
  foundation: { phase: 'Phase 0', label: 'Foundation & Config' },
  roadmap: { phase: 'Roadmap', label: 'Phases 0â€“7' },
};

export default function App() {
  const [activeView, setActiveView] = useState<ActiveView>('search');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [config, setConfig] = useState<AppConfig | null>(null);
  const [rawYaml, setRawYaml] = useState('');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [documents, setDocuments] = useState<RagDocument[]>([]);
  const [corpus, setCorpus] = useState<CorpusStats>(EMPTY_CORPUS);
  const [vectorStore, setVectorStore] = useState<VectorStoreStats>(EMPTY_VECTORS);
  const [loadingSamplesQuick, setLoadingSamplesQuick] = useState(false);

  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' | 'info' } | null>(
    null,
  );

  const notify = useCallback((message: string, tone: 'success' | 'error' | 'info' = 'info') => {
    setToast({ message, tone });
    window.setTimeout(() => {
      setToast((current) => (current?.message === message ? null : current));
    }, 5200);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [healthRes, cfgRes, docsRes] = await Promise.all([
        fetchHealth(),
        fetchConfig(),
        fetchDocuments(),
      ]);
      setHealth(healthRes);
      setConfig(cfgRes.config);
      setRawYaml(cfgRes.raw_yaml);
      setDocuments(docsRes.documents);
      setCorpus(docsRes.corpus);
      setVectorStore(docsRes.vector_store);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to reach RAG server.', 'error');
    }
  }, [notify]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleLoadSamplesQuick = async () => {
    setLoadingSamplesQuick(true);
    try {
      const res = await ingestSamples({
        ids: ['runbook-md', 'incident-txt', 'api-errors-md'],
        auto_embed: true,
      });
      await refreshAll();
      const firstErr = res.ingested.find((item) => item.embedding_status === 'error');
      if (firstErr) {
        notify(
          `Loaded 3 sample docs (${res.corpus.chunk_count} chunks). Embedding error: ${firstErr.embedding_error}`,
          'error',
        );
      } else {
        notify(
          `Loaded and embedded 3 sample docs (${res.corpus.chunk_count} chunks ready for search).`,
          'success',
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load sample documents.', 'error');
    } finally {
      setLoadingSamplesQuick(false);
    }
  };

  const crumb = BREADCRUMBS[activeView];

  return (
    <div className="min-h-screen flex bg-[#F7F8FA] text-[#0F172A]">
      <Sidebar
        activeView={activeView}
        onSelect={setActiveView}
        corpus={corpus}
        vectorStore={vectorStore}
        embeddingModel={config?.embeddings.model ?? 'gemini-embedding-2'}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-sm border-b border-[#E4E7EC] px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden rounded-md p-2 text-slate-600 hover:bg-slate-100"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 whitespace-nowrap">
              <span className="text-slate-500">{crumb.phase}</span>
              <span className="text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-[#0F172A] truncate">{crumb.label}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveView('ingest')}
            className="h-9 px-4 inline-flex items-center gap-2 rounded-md bg-[#0F766E] text-xs font-medium text-white hover:bg-[#115E59] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload Docs
          </button>
        </header>

        <main className="flex-1 w-full max-w-[1160px] mx-auto px-4 sm:px-8 py-8 sm:py-10">
          {toast && (
            <div
              role="status"
              className={`mb-6 rounded-md border px-4 py-3 text-sm flex items-center justify-between gap-4 ${
                toast.tone === 'error'
                  ? 'border-red-200 bg-red-50 text-red-800'
                  : toast.tone === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-[#E4E7EC] bg-white text-slate-700'
              }`}
            >
              <span>{toast.message}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-xs font-medium opacity-70 hover:opacity-100 cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeView === 'search' && (
            <DenseSearchView
              config={config}
              documents={documents}
              vectorStore={vectorStore}
              embeddingsReady={health?.embeddings_ready ?? true}
              onGoIngest={() => setActiveView('ingest')}
              onLoadSamplesQuick={handleLoadSamplesQuick}
              loadingSamples={loadingSamplesQuick}
            />
          )}

          {activeView === 'sparse' && <SparseSearchView documents={documents} />}
          {activeView === 'hybrid' && <HybridSearchView documents={documents} />}
          {activeView === 'ask' && <AskView documents={documents} />}
          {activeView === 'evaluation' && <EvaluationView />}

          {activeView === 'ingest' && (
            <IngestChunksView
              config={config}
              documents={documents}
              corpus={corpus}
              onRefresh={refreshAll}
              onNotify={notify}
            />
          )}

          {activeView === 'foundation' && (
            <FoundationView
              config={config}
              rawYaml={rawYaml}
              health={health}
              onConfigUpdated={(nextCfg, nextYaml) => {
                setConfig(nextCfg);
                setRawYaml(nextYaml);
              }}
              onHealthUpdated={(nextHealth) => setHealth(nextHealth)}
              onNotify={notify}
            />
          )}

          {activeView === 'roadmap' && <RoadmapView onNavigate={setActiveView} />}
        </main>
      </div>
    </div>
  );
}
