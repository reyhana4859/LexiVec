import { useState } from 'react';
import { Activity, BarChart3, Clock, Play, ShieldCheck } from 'lucide-react';
import { runEvaluationApi } from '../api';
import type { EvaluationMetrics, EvaluationReport } from '../types';

const METHODS = [
  { id: 'dense', label: 'Dense' },
  { id: 'bm25', label: 'BM25' },
  { id: 'hybrid', label: 'Hybrid' },
  { id: 'hybrid_rerank', label: 'Hybrid + Reranker' },
];

function MetricBars({ title, field, report, percentage = false }: {
  title: string;
  field: keyof EvaluationMetrics;
  report: EvaluationReport;
  percentage?: boolean;
}) {
  const values = METHODS.map(method => ({
    ...method,
    value: Number(report.overall[method.id]?.[field] ?? 0),
  }));
  const max = Math.max(...values.map(v => v.value), 0.001);

  return (
    <section className="bg-white border border-[#E4E7EC] rounded-xl p-5 space-y-5">
      <h2 className="font-semibold text-sm text-slate-800">{title}</h2>
      {values.map(item => (
        <div key={item.id} className="space-y-1.5">
          <div className="flex justify-between text-xs">
            <span className="text-slate-600">{item.label}</span>
            <strong className="text-slate-900 tabular-nums">
              {percentage ? `${(item.value * 100).toFixed(1)}%` : item.value.toFixed(2)}
            </strong>
          </div>
          <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-teal-600"
              style={{ width: `${Math.max(0, item.value / max * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </section>
  );
}

export function EvaluationView() {
  const [split, setSplit] = useState<'dev' | 'test' | 'all'>('test');
  const [report, setReport] = useState<EvaluationReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function run() {
    setLoading(true);
    setError('');
    setReport(null);
    try {
      setReport(await runEvaluationApi(split));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Evaluation failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2 text-sm font-semibold text-teal-700 mb-2">
          <BarChart3 className="w-4 h-4" /> PHASE 6
        </div>
        <h1 className="text-2xl font-bold text-slate-900">Evaluation Dashboard</h1>
        <p className="text-sm text-slate-500 mt-2">
          Compare retrieval quality and speed across four retrieval strategies.
        </p>
      </div>

      <section className="bg-white border border-[#E4E7EC] rounded-xl p-5 flex flex-wrap items-center gap-3">
        <label htmlFor="eval-split" className="text-sm font-medium text-slate-700">Dataset split</label>
        <select
          id="eval-split"
          value={split}
          onChange={e => setSplit(e.target.value as 'dev' | 'test' | 'all')}
          disabled={loading}
          className="rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white"
        >
          <option value="test">Test — held-out</option>
          <option value="dev">Development</option>
          <option value="all">All questions</option>
        </select>
        <button
          type="button"
          onClick={run}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          {loading ? <Activity className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          {loading ? 'Running evaluation...' : 'Run evaluation'}
        </button>
      </section>

      {loading && <p className="text-sm text-slate-500">Evaluating retrieval methods. This may take a little while.</p>}
      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}

      {report && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'Questions', value: report.total_questions, icon: BarChart3 },
              { label: 'Methods', value: 4, icon: ShieldCheck },
              { label: 'Best Recall@5', value: `${(Math.max(...Object.values(report.overall).map(v => v.recall_at_5)) * 100).toFixed(1)}%`, icon: Activity },
              { label: 'Best MRR', value: Math.max(...Object.values(report.overall).map(v => v.mrr)).toFixed(3), icon: Clock },
            ].map(item => (
              <div key={item.label} className="bg-white border border-[#E4E7EC] rounded-xl p-4">
                <item.icon className="w-4 h-4 text-teal-700 mb-3" />
                <p className="text-xs text-slate-500">{item.label}</p>
                <p className="text-xl font-bold text-slate-900 mt-1">{item.value}</p>
              </div>
            ))}
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <MetricBars title="Recall@5" field="recall_at_5" report={report} percentage />
            <MetricBars title="Mean Reciprocal Rank" field="mrr" report={report} />
            <MetricBars title="nDCG@5" field="ndcg_at_5" report={report} />
            <MetricBars title="Average latency (ms)" field="avg_latency_ms" report={report} />
          </div>

          <section className="bg-white border border-[#E4E7EC] rounded-xl p-5 space-y-4">
            <h2 className="font-semibold text-sm text-slate-800">Method comparison</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-slate-500 border-b">
                  <tr>
                    <th className="py-3 pr-3">Method</th>
                    <th className="py-3 pr-3">Recall@5</th>
                    <th className="py-3 pr-3">MRR</th>
                    <th className="py-3 pr-3">nDCG@5</th>
                    <th className="py-3 pr-3">Latency</th>
                    <th className="py-3">Fallbacks</th>
                  </tr>
                </thead>
                <tbody>
                  {METHODS.map(method => {
                    const m = report.overall[method.id];
                    return (
                      <tr key={method.id} className="border-b last:border-0">
                        <td className="py-3 pr-3 font-medium">{method.label}</td>
                        <td className="py-3 pr-3 tabular-nums">{(m.recall_at_5 * 100).toFixed(1)}%</td>
                        <td className="py-3 pr-3 tabular-nums">{m.mrr.toFixed(3)}</td>
                        <td className="py-3 pr-3 tabular-nums">{m.ndcg_at_5.toFixed(3)}</td>
                        <td className="py-3 pr-3 tabular-nums">{m.avg_latency_ms.toFixed(1)} ms</td>
                        <td className="py-3 tabular-nums">{m.reranker_fallbacks}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-white border border-[#E4E7EC] rounded-xl p-5 space-y-4">
            <h2 className="font-semibold text-sm text-slate-800">Query-type breakdown</h2>
            {['semantic', 'exact', 'mixed'].map(type => (
              <div key={type} className="space-y-2">
                <h3 className="text-xs font-semibold uppercase text-slate-500">{type}</h3>
                {METHODS.map(method => {
                  const m = report.by_query_type[method.id]?.[type];
                  return (
                    <div key={method.id} className="flex flex-wrap justify-between gap-2 text-xs border-b border-slate-100 pb-2">
                      <span className="text-slate-700">{method.label}</span>
                      <span className="text-slate-500 tabular-nums">
                        Recall {(m.recall_at_5 * 100).toFixed(1)}% · MRR {m.mrr.toFixed(3)} · nDCG {m.ndcg_at_5.toFixed(3)}
                      </span>
                    </div>
                  );
                })}
              </div>
            ))}
          </section>
          <p className="text-xs text-slate-400">Completed {new Date(report.completed_at).toLocaleString()}</p>
        </>
      )}
    </div>
  );
}
