import { ArrowRight } from 'lucide-react';
import type { ActiveView } from '../types';

interface RoadmapViewProps {
  onNavigate: (view: ActiveView) => void;
}

const PHASES: Array<{
  num: number;
  name: string;
  focus: string;
  doneWhen: string;
  status: 'built' | 'next';
  targetView?: ActiveView;
}> = [
  {
    num: 0,
    name: 'Foundation',
    focus: 'Project skeleton, YAML config, /health endpoint, structured logging',
    doneWhen: 'Server starts cleanly and /health returns {"status": "ok"}',
    status: 'built',
    targetView: 'foundation',
  },
  {
    num: 1,
    name: 'Ingestion & Chunking',
    focus: 'PDF, Markdown, and TXT loaders with recursive semantic chunking and metadata',
    doneWhen: 'Upload sample docs and inspect clean, coherent chunks with source info',
    status: 'built',
    targetView: 'ingest',
  },
  {
    num: 2,
    name: 'Dense Retrieval',
    focus: 'Gemini embeddings, persistent cosine-similarity vector store, top-k search',
    doneWhen: 'A natural language question returns relevant chunks from the vector store',
    status: 'built',
    targetView: 'search',
  },
  {
    num: 3,
    name: 'Sparse Retrieval (BM25)',
    focus: 'BM25 keyword index over the same chunks for exact IDs and error codes',
    doneWhen: 'Queries containing exact terms (error codes, IDs) return accurate hits',
    status: 'built',
    targetView: 'sparse',
  },
  {
    num: 4,
    name: 'Hybrid Search + Reranking',
    focus: 'Reciprocal Rank Fusion (RRF) of dense + BM25 plus configurable cross-encoder reranker with RRF fallback',
    doneWhen: 'Hybrid + rerank outperforms pure vector or pure BM25 on mixed queries',
    status: 'built',
    targetView: 'hybrid',
  },
  {
    num: 5,
    name: 'Generation + Citations',
    focus: 'Strict context-only LLM generation with extracted and verified quotes',
    doneWhen: 'Answers stay grounded and every citation traces back to real chunk text',
    status: 'next',
  },
  {
    num: 6,
    name: 'API + UI + Packaging',
    focus: 'Final /query and /ingest polish, golden eval set, Docker packaging',
    doneWhen: 'Anyone can start the stack, upload docs, and query with verified citations',
    status: 'next',
  },
  {
    num: 7,
    name: 'Advanced Features',
    focus: 'Query rewriting/HyDE, streaming answers, eval harness, feedback loop',
    doneWhen: 'Post-MVP enhancements added incrementally as needed',
    status: 'next',
  },
];

export function RoadmapView({ onNavigate }: RoadmapViewProps) {
  return (
    <div className="space-y-8">
      <div className="space-y-1.5">
        <h1 className="font-display text-[28px] sm:text-[32px] font-semibold tracking-tight text-[#0F172A] leading-tight">
          Phase-wise build roadmap
        </h1>
        <p className="text-[15px] text-slate-600 max-w-2xl leading-relaxed">
          Phases 0–4 are implemented; retrieval evaluation is available in the evaluation folder. Each phase completes its
          verification checkpoint before adding the next retrieval or generation layer.
        </p>
      </div>

      <div className="rounded-lg border border-[#E4E7EC] bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse min-w-[700px]">
          <thead>
            <tr className="border-b border-[#E4E7EC] text-xs font-medium text-slate-500">
              <th className="py-3 px-5 w-16">Phase</th>
              <th className="py-3 px-4">Name</th>
              <th className="py-3 px-4">Focus &amp; done checkpoint</th>
              <th className="py-3 px-5 text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E4E7EC] text-sm">
            {PHASES.map((phase) => (
              <tr key={phase.num} className="hover:bg-slate-50/70 transition-colors">
                <td className="py-4 px-5 font-mono text-xs font-semibold text-slate-500 tabular-nums align-top">
                  0{phase.num}
                </td>
                <td className="py-4 px-4 align-top">
                  <div className="font-medium text-[#0F172A]">{phase.name}</div>
                </td>
                <td className="py-4 px-4 align-top space-y-1">
                  <p className="text-slate-700">{phase.focus}</p>
                  <p className="text-xs text-slate-500">
                    Done when: {phase.doneWhen}
                  </p>
                </td>
                <td className="py-4 px-5 text-right align-top whitespace-nowrap">
                  {phase.status === 'built' && phase.targetView ? (
                    <button
                      type="button"
                      onClick={() => onNavigate(phase.targetView!)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#0F766E] hover:text-[#115E59] cursor-pointer"
                    >
                      Built · Open
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <span className="text-xs text-slate-400">Queued</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
