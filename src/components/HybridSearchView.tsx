import { useState } from 'react';
import { Search, Loader2 } from 'lucide-react';
import { runHybridSearchApi } from '../api';
import type { HybridSearchResponse, RagDocument } from '../types';

export function HybridSearchView({ documents }: { documents: RagDocument[] }) {
  const [query, setQuery] = useState('');
  const [topK, setTopK] = useState(5);
  const [candidateCount, setCandidateCount] = useState(30);
  const [docId, setDocId] = useState('');
  const [rerank, setRerank] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [response, setResponse] = useState<HybridSearchResponse | null>(null);
  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!query.trim()) { setError('Enter a search query.'); return; }
    setLoading(true); setError('');
    try { setResponse(await runHybridSearchApi({ query: query.trim(), top_k: topK, candidate_count: candidateCount, doc_id: docId || undefined, rerank })); }
    catch (e) { setError(e instanceof Error ? e.message : 'Hybrid search failed.'); }
    finally { setLoading(false); }
  };
  return <div className="space-y-7">
    <header className="space-y-2"><h1 className="font-display text-[30px] font-semibold tracking-tight">Hybrid search & reranking</h1><p className="text-sm text-slate-600 max-w-2xl">Combines semantic dense retrieval and BM25 keyword retrieval using Reciprocal Rank Fusion (RRF, k = 60), with optional cross-encoder reranking.</p></header>
    <form onSubmit={(e) => void search(e)} className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-4">
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ask a semantic, exact-term, or mixed question…" className="h-11 w-full rounded-md border border-[#D0D5DD] px-3 text-sm" />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
        <label className="space-y-1">Final top K<select value={topK} onChange={(e) => setTopK(Number(e.target.value))} className="w-full h-9 rounded border px-2"><option>3</option><option>5</option><option>10</option><option>20</option></select></label>
        <label className="space-y-1">Candidates per retriever<select value={candidateCount} onChange={(e) => setCandidateCount(Number(e.target.value))} className="w-full h-9 rounded border px-2"><option>10</option><option>20</option><option>30</option><option>50</option></select></label>
        <label className="space-y-1">Document filter<select value={docId} onChange={(e) => setDocId(e.target.value)} className="w-full h-9 rounded border px-2"><option value="">All documents</option>{documents.map(d => <option key={d.id} value={d.id}>{d.filename}</option>)}</select></label>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={rerank} onChange={e => setRerank(e.target.checked)} /> Enable cross-encoder reranking</label>
      <button disabled={loading} className="h-10 px-5 rounded-md bg-[#0F766E] text-white text-sm font-medium inline-flex items-center gap-2 disabled:opacity-60">{loading ? <Loader2 className="h-4 w-4 animate-spin"/> : <Search className="h-4 w-4"/>} Run hybrid search</button>
    </form>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {response && <section className="space-y-3"><div className="flex flex-wrap justify-between gap-2 text-xs text-slate-500"><span>{response.candidate_count} fused candidates · RRF k={response.rrf_k}</span><span>{response.latency_ms.total} ms total · reranker {response.reranker.used ? 'used' : response.reranker.fallback ? 'failed — RRF fallback' : 'off'}</span></div>
      {response.results.map(r => <article key={r.chunk_id} className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-2"><div className="flex justify-between gap-3"><div><div className="text-xs text-slate-500">#{r.rank} · {r.source} · {r.chunk_id}</div><h3 className="font-semibold">{r.title}</h3></div><div className="text-right text-xs font-mono space-y-1"><div>RRF {r.score_fusion.toFixed(5)}</div><div>Dense {r.score_dense?.toFixed(4) ?? '—'}</div><div>BM25 {r.score_bm25?.toFixed(4) ?? '—'}</div><div>Rerank {r.score_rerank?.toFixed(4) ?? '—'}</div></div></div><p className="text-sm leading-relaxed text-slate-700 whitespace-pre-line">{r.text}</p></article>)}
    </section>}
  </div>;
}
