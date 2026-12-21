import { useState } from 'react';
import { Search, Loader2 } from 'lucide-react';
import { runKeywordSearchApi } from '../api';
import type { KeywordSearchResponse, RagDocument } from '../types';

export function SparseSearchView({ documents }: { documents: RagDocument[] }) {
  const [query, setQuery] = useState('');
  const [topK, setTopK] = useState(6);
  const [docId, setDocId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<KeywordSearchResponse | null>(null);
  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!query.trim()) { setError('Enter a keyword, product name, ID, or error code.'); return; }
    setLoading(true); setError(null);
    try { setResponse(await runKeywordSearchApi({ query: query.trim(), top_k: topK, doc_id: docId || undefined })); }
    catch (err) { setError(err instanceof Error ? err.message : 'Keyword retrieval failed.'); }
    finally { setLoading(false); }
  };
  return <div className="space-y-7">
    <header className="space-y-2"><h1 className="font-display text-[28px] sm:text-[32px] font-semibold tracking-tight text-[#0F172A]">Sparse keyword retrieval</h1><p className="text-[15px] text-slate-600 max-w-2xl">Search document chunks using BM25 keyword ranking. Best for exact terms, product names, IDs, and error codes such as <code>ERR-5034</code>.</p></header>
    <form onSubmit={(e) => void search(e)} className="rounded-lg border border-[#E4E7EC] bg-white p-5 sm:p-6 space-y-4">
      <label className="block text-sm font-medium text-slate-700" htmlFor="bm25-query">Keyword query</label>
      <div className="flex flex-col sm:flex-row gap-3"><input id="bm25-query" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Try ERR-5034, SKU-1234, or a product name" className="h-11 flex-1 rounded-md border border-[#D0D5DD] px-3 text-sm outline-none focus:border-[#0F766E]" /><button disabled={loading} className="h-11 px-5 inline-flex items-center justify-center gap-2 rounded-md bg-[#0F766E] text-sm font-medium text-white hover:bg-[#115E59] disabled:opacity-60">{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Search keywords</button></div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><label className="space-y-1.5 text-sm"><span className="block font-medium text-slate-700">Maximum results</span><select value={topK} onChange={(e) => setTopK(Number(e.target.value))} className="w-full h-9 rounded-md border border-[#D0D5DD] bg-white px-2.5"><option value={3}>3</option><option value={6}>6</option><option value={10}>10</option><option value={25}>25</option></select></label><label className="space-y-1.5 text-sm"><span className="block font-medium text-slate-700">Scope to document</span><select value={docId} onChange={(e) => setDocId(e.target.value)} className="w-full h-9 rounded-md border border-[#D0D5DD] bg-white px-2.5"><option value="">All documents ({documents.length})</option>{documents.map((doc) => <option key={doc.id} value={doc.id}>{doc.filename}</option>)}</select></label></div>
      <div className="flex flex-wrap gap-2 text-xs">{['ERR-5034', 'SEV-1', 'rate limit', 'SKU-1234'].map((term) => <button key={term} type="button" onClick={() => setQuery(term)} className="rounded-full border border-[#D0D5DD] px-3 py-1.5 text-slate-600 hover:border-[#0F766E] hover:text-[#0F766E]">{term}</button>)}</div>
    </form>
    {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
    {response && <section className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E7EC] pb-3 text-sm"><h2 className="font-display text-lg font-semibold">{response.results.length} matching chunks</h2><span className="font-mono text-xs text-slate-500">{response.chunks_searched} chunks searched · {response.search_ms} ms</span></div>
      {response.results.length === 0 ? <div className="rounded-lg border border-[#E4E7EC] bg-white p-8 text-center text-sm text-slate-600">No keyword matches found. Try another term or remove the document filter.</div> : <div className="rounded-lg border border-[#E4E7EC] bg-white divide-y divide-[#E4E7EC]">{response.results.map((item) => <article key={item.chunk_id} className="p-5 space-y-2"><div className="flex flex-wrap justify-between gap-2"><div><div className="text-xs text-slate-500">#{item.rank} · {item.source} · chunk {item.chunk_index}</div><h3 className="font-semibold text-[#0F172A]">{item.title}</h3></div><div className="text-right"><div className="font-mono font-semibold text-[#0F766E]">{item.score_bm25.toFixed(4)}</div><div className="text-[11px] text-slate-500">BM25 score</div></div></div><p className="text-sm leading-relaxed text-slate-700 whitespace-pre-line">{item.text}</p><div className="font-mono text-[11px] text-slate-400">{item.chunk_id}</div></article>)}</div>}
    </section>}
  </div>;
}
