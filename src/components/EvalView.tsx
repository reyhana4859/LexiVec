import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Play, XCircle } from 'lucide-react';
import { fetchEvalQuestionsApi, runEvalApi } from '../api';
import type { EvalRunResponse, EvalSplit, RagDocument } from '../types';

interface EvalViewProps {
  documents: RagDocument[];
  onLoadSamplesQuick: () => Promise<void>;
  loadingSamples: boolean;
}

const SPLIT_LABELS: Array<{ id: EvalSplit; label: string; desc: string }> = [
  { id: 'golden', label: 'Golden (10)', desc: 'Curated semantic, exact, and mixed benchmark set' },
  { id: 'dev', label: 'Dev split (18)', desc: 'Tuning subset from evaluation/questions.json' },
  { id: 'test', label: 'Test split (18)', desc: 'Held-out retrieval benchmark' },
  { id: 'all', label: 'All (36)', desc: 'Complete labeled evaluation suite' },
];

export function EvalView({ documents, onLoadSamplesQuick, loadingSamples }: EvalViewProps) {
  const [split, setSplit] = useState<EvalSplit>('golden');
  const [previewCount, setPreviewCount] = useState<number>(10);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<EvalRunResponse | null>(null);

  useEffect(() => {
    void fetchEvalQuestionsApi(split)
      .then((res) => setPreviewCount(res.count))
      .catch(() => {});
  }, [split]);

  const handleRun = async () => {
    setRunning(true);
    setError(null);
    try {
      const result = await runEvalApi(split);
      setReport(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation run failed.');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-7">
      <header className="space-y-1.5">
        <h1 className="font-display text-[28px] sm:text-[32px] font-semibold tracking-tight text-[#0F172A] leading-tight">
          Golden evaluation suite
        </h1>
        <p className="text-[15px] text-slate-600 max-w-2xl leading-relaxed">
          Compares BM25, dense vector search, and hybrid RRF on labeled semantic, exact-code, and mixed queries using Recall@5, MRR, and nDCG@5.
        </p>
      </header>

      <div className="rounded-lg border border-[#E4E7EC] bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-wrap gap-2">
          {SPLIT_LABELS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSplit(item.id)}
              title={item.desc}
              className={`h-9 px-3.5 rounded-md border text-xs font-medium transition-colors cursor-pointer ${
                split === item.id
                  ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]'
                  : 'border-[#E4E7EC] bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {documents.length === 0 && (
            <button
              type="button"
              onClick={() => void onLoadSamplesQuick()}
              disabled={loadingSamples}
              className="h-9 px-3.5 rounded-md border border-[#D0D5DD] bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-60"
            >
              {loadingSamples ? 'Loading…' : 'Load sample docs'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleRun()}
            disabled={running}
            className="h-9 px-4 rounded-md bg-[#0F766E] text-white text-xs font-medium inline-flex items-center gap-2 hover:bg-[#115E59] disabled:opacity-60 cursor-pointer"
          >
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            {running ? `Running ${previewCount} queries…` : `Run ${previewCount} questions`}
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {report && (
        <div className="space-y-6">
          {report.dense_skipped_reason && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-900">
              {report.dense_skipped_reason}
            </div>
          )}

          <div className="rounded-lg border border-[#E4E7EC] bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[640px]">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-xs font-medium text-slate-500">
                  <th className="py-3 px-5">Method</th>
                  <th className="py-3 px-4 text-right">Queries</th>
                  <th className="py-3 px-4 text-right">Recall@5</th>
                  <th className="py-3 px-4 text-right">MRR</th>
                  <th className="py-3 px-4 text-right">nDCG@5</th>
                  <th className="py-3 px-5 text-right">Avg latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC] text-sm font-mono tabular-nums">
                {report.summary.map((row) => (
                  <tr key={row.method} className="hover:bg-slate-50/60">
                    <td className="py-3.5 px-5 font-sans font-medium text-[#0F172A] capitalize">
                      {row.method === 'bm25' ? 'BM25 (sparse)' : row.method === 'dense' ? 'Dense (vector)' : 'Hybrid (RRF)'}
                    </td>
                    <td className="py-3.5 px-4 text-right text-slate-600">{row.queries}</td>
                    <td className="py-3.5 px-4 text-right text-[#0F172A]">
                      {row.available ? row.recall_at_5.toFixed(3) : '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right text-[#0F172A]">
                      {row.available ? row.mrr.toFixed(3) : '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right text-[#0F172A]">
                      {row.available ? row.ndcg_at_5.toFixed(3) : '—'}
                    </td>
                    <td className="py-3.5 px-5 text-right text-slate-500">
                      {row.available ? `${row.avg_latency_ms} ms` : 'unavailable'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-lg border border-[#E4E7EC] bg-white overflow-x-auto">
            <div className="px-5 py-3 border-b border-[#E4E7EC] flex items-center justify-between text-xs text-slate-500">
              <span className="font-medium text-slate-700">
                Per-question breakdown ({report.questions.length})
              </span>
              <span className="font-mono">
                {report.corpus_documents} docs · {report.corpus_chunks} chunks
              </span>
            </div>
            <table className="w-full text-left border-collapse min-w-[740px]">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-xs font-medium text-slate-500">
                  <th className="py-3 px-5 w-16">ID</th>
                  <th className="py-3 px-3 w-20">Type</th>
                  <th className="py-3 px-3">Question</th>
                  <th className="py-3 px-3 text-center">BM25</th>
                  <th className="py-3 px-3 text-center">Dense</th>
                  <th className="py-3 px-5 text-center">Hybrid</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC] text-sm">
                {report.questions.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/60">
                    <td className="py-3 px-5 font-mono text-xs text-slate-500">{row.id}</td>
                    <td className="py-3 px-3 text-xs capitalize text-slate-600">{row.type}</td>
                    <td className="py-3 px-3 space-y-0.5">
                      <div className="text-slate-800">{row.question}</div>
                      <div className="text-[11px] font-mono text-slate-400">
                        expect: {row.relevant_sources.join(', ')}
                      </div>
                    </td>
                    {(['bm25', 'dense', 'hybrid'] as const).map((m) => {
                      const entry = row.methods[m];
                      return (
                        <td key={m} className="py-3 px-3 text-center font-mono text-xs">
                          {!entry.available ? (
                            <span className="text-slate-300">—</span>
                          ) : entry.hit_at_5 ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <CheckCircle2 className="h-3.5 w-3.5" />#{entry.rank}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-red-600">
                              <XCircle className="h-3.5 w-3.5" />miss
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
