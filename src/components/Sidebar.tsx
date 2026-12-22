import { Database, Layers, Map, MessageCircle, ChartNoAxesCombined, Search, Server, X } from 'lucide-react';
import type { ActiveView, CorpusStats, VectorStoreStats } from '../types';

interface SidebarProps {
  activeView: ActiveView;
  onSelect: (view: ActiveView) => void;
  corpus: CorpusStats;
  vectorStore: VectorStoreStats;
  embeddingModel: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{
  id: ActiveView;
  label: string;
  phase: string;
  icon: typeof Search;
}> = [
  { id: 'search', label: 'Dense Search', phase: 'Phase 2', icon: Search },
  { id: 'sparse', label: 'Keyword Search', phase: 'Phase 3', icon: Search },
  { id: 'hybrid', label: 'Hybrid Search', phase: 'Phase 4', icon: Layers },
  { id: 'ask', label: 'Grounded Q&A', phase: 'Phase 5', icon: MessageCircle },
  { id: 'evaluation', label: 'Evaluation', phase: 'Phase 6', icon: ChartNoAxesCombined },
  { id: 'ingest', label: 'Ingest & Chunks', phase: 'Phase 1', icon: Database },
  { id: 'foundation', label: 'Foundation', phase: 'Phase 0', icon: Server },
  { id: 'roadmap', label: 'Build Roadmap', phase: '0â€“7', icon: Map },
];

export function Sidebar({
  activeView,
  onSelect,
  corpus,
  vectorStore,
  embeddingModel,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const content = (
    <div className="flex h-full flex-col bg-white border-r border-[#E4E7EC]">
      <div className="flex items-center justify-between px-5 h-16 border-b border-[#E4E7EC]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#0F766E] text-white">
            <Layers className="h-4 w-4" strokeWidth={2} />
          </div>
          <span className="font-display text-[17px] font-bold tracking-tight text-[#0F172A] whitespace-nowrap">
            HybridRAG
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="lg:hidden rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-5 space-y-1" aria-label="Pipeline workspace">
        <div className="px-3 pb-2 text-xs font-medium text-slate-500">
          Workspace
        </div>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelect(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between gap-2 rounded-md px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]/40 ${
                active
                  ? 'bg-[#F0FDFA] text-[#0F766E]'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-[#0F172A]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`h-4 w-4 shrink-0 ${active ? 'text-[#0F766E]' : 'text-slate-400'}`}
                  strokeWidth={active ? 2.2 : 1.8}
                />
                <span className="truncate">{item.label}</span>
              </span>
              <span
                className={`text-xs font-mono shrink-0 ${
                  active ? 'text-[#0F766E]/80' : 'text-slate-400'
                }`}
              >
                {item.phase}
              </span>
            </button>
          );
        })}
      </nav>

      <div className="border-t border-[#E4E7EC] px-5 py-4 space-y-3 text-xs">
        <div className="font-medium text-slate-500">Index Snapshot</div>
        <dl className="space-y-2 text-slate-600">
          <div className="flex items-center justify-between gap-2">
            <dt>Documents</dt>
            <dd className="font-mono font-medium text-[#0F172A] tabular-nums">
              {corpus.document_count}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt>Chunks</dt>
            <dd className="font-mono font-medium text-[#0F172A] tabular-nums">
              {corpus.chunk_count}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2">
            <dt>Vectors</dt>
            <dd className="font-mono font-medium text-[#0F172A] tabular-nums">
              {vectorStore.vector_count}
            </dd>
          </div>
          {vectorStore.dimensions ? (
            <div className="flex items-center justify-between gap-2">
              <dt>Dimensions</dt>
              <dd className="font-mono font-medium text-[#0F172A] tabular-nums">
                {vectorStore.dimensions}
              </dd>
            </div>
          ) : null}
        </dl>
        <div className="pt-2 border-t border-[#E4E7EC] text-slate-500 truncate" title={embeddingModel}>
          Model: <span className="font-mono text-slate-700">{embeddingModel}</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[248px] shrink-0 h-screen sticky top-0">
        {content}
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[264px] max-w-[85vw] h-full shadow-xl">
            {content}
          </aside>
        </div>
      )}
    </>
  );
}
