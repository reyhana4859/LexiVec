import { useState } from 'react';
import { MessageCircle, Search, ShieldCheck, AlertTriangle, Loader2 } from 'lucide-react';
import { runGroundedQueryApi } from '../api';
import type { GroundedQueryResponse, RagDocument } from '../types';

export function AskView({ documents }: { documents: RagDocument[] }) {
  const [query, setQuery] = useState('');
  const [docId, setDocId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<GroundedQueryResponse | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!query.trim()) return;
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const response = await runGroundedQueryApi({
        query: query.trim(),
        doc_id: docId || undefined,
        top_k: 5,
        rerank: true,
      });
      setResult(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Grounded query failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2 text-[#0F766E] text-sm font-semibold mb-2">
          <MessageCircle className="w-4 h-4" /> PHASE 5
        </div>
        <h1 className="text-2xl font-bold text-[#0F172A]">Grounded Q&A</h1>
        <p className="text-sm text-slate-500 mt-2">
          Ask questions and get answers grounded in your documents with verified citations.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="bg-white border border-[#E4E7EC] rounded-xl p-5 space-y-4">
        <label className="block text-sm font-medium text-slate-700" htmlFor="grounded-query">
          Your question
        </label>
        <textarea
          id="grounded-query"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          maxLength={2000}
          rows={4}
          placeholder="Ask something about your indexed documents..."
          className="w-full rounded-lg border border-slate-200 p-3 text-sm outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-teal-100"
        />
        <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
          <select
            value={docId}
            onChange={(e) => setDocId(e.target.value)}
            className="flex-1 rounded-lg border border-slate-200 px-3 py-2.5 text-sm bg-white"
          >
            <option value="">Search all documents</option>
            {documents.map((doc) => (
              <option key={doc.id} value={doc.id}>{doc.filename}</option>
            ))}
          </select>
          <button
            type="submit"
            disabled={loading || !query.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F766E] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#115E59] disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
            {loading ? 'Generating...' : 'Ask question'}
          </button>
        </div>
        <p className="text-xs text-slate-400 text-right">{query.length}/2000</p>
      </form>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-5">
          {result.insufficient_context && (
            <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              Insufficient context: the indexed documents do not provide enough evidence to answer confidently.
            </div>
          )}

          <section className="rounded-xl border border-[#E4E7EC] bg-white p-5 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F766E]">
              <ShieldCheck className="w-4 h-4" /> Grounded answer
            </div>
            <p className="text-sm leading-7 text-slate-800 whitespace-pre-wrap">{result.answer}</p>
          </section>

          {result.claims.length > 0 && (
            <section className="rounded-xl border border-[#E4E7EC] bg-white p-5 space-y-4">
              <h2 className="font-semibold text-sm text-slate-800">Verified claims</h2>
              {result.claims.map((claim, index) => (
                <div key={index} className="border-l-2 border-teal-600 pl-4 space-y-2">
                  <p className="text-sm text-slate-800">{claim.text}</p>
                  <p className="text-xs text-slate-500">
                    {claim.citations.length} verified citation(s)
                  </p>
                </div>
              ))}
            </section>
          )}

          {result.citations.length > 0 && (
            <section className="rounded-xl border border-[#E4E7EC] bg-white p-5 space-y-4">
              <h2 className="font-semibold text-sm text-slate-800">
                Verified sources ({result.citations.length})
              </h2>
              {result.citations.map((citation, index) => (
                <div key={`${citation.chunk_id}-${index}`} className="rounded-lg bg-slate-50 p-4 space-y-2">
                  <div className="flex flex-wrap justify-between gap-2 text-xs font-medium text-[#0F766E]">
                    <span>{citation.source}</span>
                    <span>{citation.page != null ? `Page ${citation.page}` : 'Page unavailable'}</span>
                  </div>
                  <blockquote className="text-sm text-slate-700 italic">"{citation.quote}"</blockquote>
                  <p className="text-xs text-slate-400">Chunk: {citation.chunk_id}</p>
                </div>
              ))}
            </section>
          )}

          {result.rejected_citations.length > 0 && (
            <section className="rounded-xl border border-amber-200 bg-amber-50 p-5 space-y-3">
              <h2 className="font-semibold text-sm text-amber-900">
                Rejected citations ({result.rejected_citations.length})
              </h2>
              {result.rejected_citations.map((citation, index) => (
                <div key={index} className="text-sm text-amber-900 space-y-1">
                  <p>{citation.claim}</p>
                  <p className="text-xs">Reason: {citation.reason}</p>
                </div>
              ))}
            </section>
          )}

          <p className="text-xs text-slate-400">
            Retrieval latency: {result.retrieval.latency_ms.total.toFixed(1)} ms
          </p>
        </div>
      )}
    </div>
  );
}
