import { Fragment, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Upload,
} from 'lucide-react';
import { runGroundedQueryApi } from '../api';
import type {
  AnswerConfidence,
  AppConfig,
  GroundedQueryResponse,
  RagDocument,
  VectorStoreStats,
  VerifiedCitation,
} from '../types';

interface AskViewProps {
  config: AppConfig | null;
  documents: RagDocument[];
  vectorStore: VectorStoreStats;
  generationReady: boolean;
  onGoIngest: () => void;
  onLoadSamplesQuick: () => Promise<void>;
  loadingSamples: boolean;
}

const SUGGESTED_QUESTIONS = [
  'What recovery steps should on-call engineers take when ERR-5034 appears?',
  'How should we mitigate database connection pool saturation safely?',
  'What is the SEV-1 response SLA and regulatory breach notice window?',
  'How do we roll back a faulty canary deployment without dropping traffic?',
];

const CONFIDENCE_META: Record<
  AnswerConfidence,
  { label: string; className: string }
> = {
  high: {
    label: 'High confidence',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  },
  medium: {
    label: 'Medium confidence',
    className: 'border-teal-200 bg-teal-50 text-teal-800',
  },
  low: {
    label: 'Low confidence',
    className: 'border-amber-200 bg-amber-50 text-amber-800',
  },
  insufficient_context: {
    label: 'Insufficient context',
    className: 'border-slate-200 bg-slate-100 text-slate-700',
  },
};

function renderHighlightedChunk(text: string, citation?: VerifiedCitation) {
  if (
    !citation ||
    citation.start_offset === null ||
    citation.end_offset === null ||
    citation.start_offset < 0 ||
    citation.end_offset > text.length ||
    citation.end_offset <= citation.start_offset
  ) {
    return <span className="whitespace-pre-line">{text}</span>;
  }

  const before = text.slice(0, citation.start_offset);
  const match = text.slice(citation.start_offset, citation.end_offset);
  const after = text.slice(citation.end_offset);
  return (
    <span className="whitespace-pre-line">
      {before}
      <mark className="bg-teal-100 text-teal-950 rounded px-0.5 py-0.5 font-medium">
        {match}
      </mark>
      {after}
    </span>
  );
}

export function AskView({
  config,
  documents,
  vectorStore,
  generationReady,
  onGoIngest,
  onLoadSamplesQuick,
  loadingSamples,
}: AskViewProps) {
  const [query, setQuery] = useState('');
  const [topK, setTopK] = useState(config?.generation?.max_context_chunks ?? 5);
  const [candidateCount, setCandidateCount] = useState(
    config?.retrieval.hybrid_candidate_count ?? 30,
  );
  const [docId, setDocId] = useState('');
  const [rerank, setRerank] = useState(config?.retrieval.reranker_enabled ?? false);
  const [showOptions, setShowOptions] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<GroundedQueryResponse | null>(null);
  const [activeCitationId, setActiveCitationId] = useState<string | null>(null);
  const [showTrace, setShowTrace] = useState(false);
  const [history, setHistory] = useState<
    Array<{ query: string; confidence: AnswerConfidence; verified: number; totalMs: number }>
  >([]);

  const executeQuery = async (override?: string) => {
    const q = (override ?? query).trim();
    if (!q) {
      setError('Enter a question to query the indexed documents.');
      return;
    }
    if (override !== undefined) {
      setQuery(override);
    }
    setLoading(true);
    setError(null);
    setActiveCitationId(null);

    try {
      const result = await runGroundedQueryApi({
        query: q,
        top_k: topK,
        candidate_count: candidateCount,
        doc_id: docId || undefined,
        rerank,
      });
      setResponse(result);
      setHistory((prev) => {
        const rest = prev.filter((item) => item.query.toLowerCase() !== q.toLowerCase());
        return [
          {
            query: q,
            confidence: result.confidence,
            verified: result.citations.length,
            totalMs: result.latency_ms.total,
          },
          ...rest,
        ].slice(0, 6);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Grounded query failed.');
    } finally {
      setLoading(false);
    }
  };

  const focusCitation = (label: string) => {
    if (!response) return;
    const match = response.citations.find(
      (c) => c.label.toUpperCase() === label.toUpperCase(),
    );
    if (!match) return;
    setActiveCitationId(match.id);
    setShowTrace(true);
    const el = document.getElementById(`trace-chunk-${match.chunk_id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const renderAnswerWithCitations = (text: string) => {
    const parts = text.split(/(\[S\d+\])/gi);
    return parts.map((part, idx) => {
      const match = part.match(/^\[(S\d+)\]$/i);
      if (!match) {
        return <Fragment key={idx}>{part}</Fragment>;
      }
      const label = match[1].toUpperCase();
      const verifiedMatch = response?.citations.find(
        (c) => c.label.toUpperCase() === label,
      );
      return (
        <button
          key={idx}
          type="button"
          onClick={() => focusCitation(label)}
          title={
            verifiedMatch
              ? `${verifiedMatch.source}${verifiedMatch.page ? ` · p.${verifiedMatch.page}` : ''}`
              : `Source ${label}`
          }
          className={`inline-flex items-center mx-0.5 px-1.5 py-0 rounded font-mono text-[11px] font-semibold align-baseline transition-colors cursor-pointer ${
            verifiedMatch
              ? 'bg-[#F0FDFA] text-[#0F766E] border border-teal-200 hover:bg-teal-100'
              : 'bg-amber-50 text-amber-800 border border-amber-200'
          }`}
        >
          {label}
        </button>
      );
    });
  };

  const activeCitation = response?.citations.find((c) => c.id === activeCitationId);
  const hasCorpus = documents.length > 0 && vectorStore.vector_count > 0;

  return (
    <div className="space-y-7">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="font-display text-[28px] sm:text-[32px] font-semibold tracking-tight text-[#0F172A] leading-tight">
            Ask with verified citations
          </h1>
          <p className="text-[15px] text-slate-600 max-w-2xl leading-relaxed">
            Runs hybrid retrieval (dense + BM25 RRF), generates a strict context-only answer with{' '}
            <span className="font-mono text-xs text-slate-700">
              {config?.generation?.model ?? 'gemini-helium'}
            </span>
            , and verifies every quoted citation directly against source chunks.
          </p>
        </div>
        {response && (
          <button
            type="button"
            onClick={() => setShowTrace((v) => !v)}
            className="h-9 px-3.5 inline-flex items-center gap-2 rounded-md border border-[#E4E7EC] bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer self-start sm:self-auto shrink-0"
          >
            {showTrace ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {showTrace ? 'Hide trace' : 'Show retrieval trace'}
          </button>
        )}
      </header>

      {!generationReady && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-sm text-amber-900 flex items-start gap-3">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-medium">Gemini API key not configured on server</div>
            <p className="text-xs text-amber-800 leading-relaxed">
              Add <span className="font-mono">GEMINI_API_KEY</span> in <strong>Settings &gt; Secrets</strong> to run
              embeddings and grounded answer generation. BM25 keyword search and BM25 evaluation still run locally.
            </p>
          </div>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void executeQuery();
        }}
        className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ask a question across your internal runbooks, policies, or PDFs…"
            className="h-11 flex-1 rounded-md border border-[#D0D5DD] px-3.5 text-sm text-[#0F172A] placeholder:text-slate-400 focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/15"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowOptions((v) => !v)}
              aria-label="Toggle retrieval options"
              className={`h-11 px-3 rounded-md border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                showOptions
                  ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]'
                  : 'border-[#D0D5DD] bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span className="hidden sm:inline">Options</span>
            </button>
            <button
              type="submit"
              disabled={loading}
              className="h-11 px-5 rounded-md bg-[#0F766E] text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-[#115E59] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {loading ? 'Generating…' : 'Ask'}
            </button>
          </div>
        </div>

        {showOptions && (
          <div className="pt-3 border-t border-[#E4E7EC] grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1 text-slate-600">
              <span className="font-medium">Context chunks (top-k)</span>
              <select
                value={topK}
                onChange={(e) => setTopK(Number(e.target.value))}
                className="w-full h-9 rounded-md border border-[#D0D5DD] bg-white px-2.5 text-sm text-[#0F172A]"
              >
                {[3, 5, 6, 8, 10].map((v) => (
                  <option key={v} value={v}>
                    {v} chunks
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-slate-600">
              <span className="font-medium">Candidates per retriever</span>
              <select
                value={candidateCount}
                onChange={(e) => setCandidateCount(Number(e.target.value))}
                className="w-full h-9 rounded-md border border-[#D0D5DD] bg-white px-2.5 text-sm text-[#0F172A]"
              >
                {[10, 20, 30, 50].map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-slate-600">
              <span className="font-medium">Document filter</span>
              <select
                value={docId}
                onChange={(e) => setDocId(e.target.value)}
                className="w-full h-9 rounded-md border border-[#D0D5DD] bg-white px-2.5 text-sm text-[#0F172A]"
              >
                <option value="">All documents</option>
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.filename}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 pt-5 text-slate-700 font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={rerank}
                onChange={(e) => setRerank(e.target.checked)}
                className="rounded border-[#D0D5DD] accent-[#0F766E]"
              />
              Cross-encoder rerank
            </label>
          </div>
        )}

        <div className="flex flex-wrap gap-2 pt-1">
          {SUGGESTED_QUESTIONS.map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => void executeQuery(sample)}
              disabled={loading}
              className="rounded-md border border-[#E4E7EC] bg-slate-50 px-2.5 py-1.5 text-left text-xs text-slate-600 hover:border-teal-200 hover:bg-[#F0FDFA] hover:text-[#0F766E] transition-colors cursor-pointer disabled:opacity-60"
            >
              {sample}
            </button>
          ))}
        </div>
      </form>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      )}

      {!hasCorpus && !response && (
        <div className="rounded-lg border border-dashed border-[#D0D5DD] bg-white p-8 text-center space-y-4">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-[#F0FDFA] text-[#0F766E]">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="font-display text-lg font-semibold text-[#0F172A]">
              No embedded documents yet
            </h2>
            <p className="text-sm text-slate-600">
              Load the 3 sample internal docs or upload your own PDF, Markdown, or TXT files to ask grounded questions with verified citations.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void onLoadSamplesQuick()}
              disabled={loadingSamples}
              className="h-9 px-4 rounded-md bg-[#0F766E] text-xs font-medium text-white hover:bg-[#115E59] inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              {loadingSamples ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {loadingSamples ? 'Loading samples…' : 'Load 3 sample docs'}
            </button>
            <button
              type="button"
              onClick={onGoIngest}
              className="h-9 px-4 rounded-md border border-[#D0D5DD] bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-2 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload documents
            </button>
          </div>
        </div>
      )}

      {response && (
        <div className="space-y-5">
          <section className="rounded-lg border border-[#E4E7EC] bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E4E7EC] flex flex-wrap items-center justify-between gap-3 bg-slate-50/60">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                    CONFIDENCE_META[response.confidence].className
                  }`}
                >
                  {response.grounded ? (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5" />
                  )}
                  {CONFIDENCE_META[response.confidence].label}
                </span>
                <span className="text-xs font-mono text-slate-600 tabular-nums">
                  {response.citations.length} verified
                  {response.rejected_citations.length > 0
                    ? ` · ${response.rejected_citations.length} rejected`
                    : ''}
                </span>
              </div>
              <div className="text-xs font-mono text-slate-500 tabular-nums">
                {response.latency_ms.retrieve}ms retrieve · {response.latency_ms.generate}ms gen ·{' '}
                {response.latency_ms.total}ms total
              </div>
            </div>

            <div className="p-6 space-y-5">
              <div className="text-[15px] leading-relaxed text-[#0F172A] whitespace-pre-line">
                {renderAnswerWithCitations(response.answer_text)}
              </div>

              {response.inline_labels_invalid.length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Ignored unknown inline source references:{' '}
                  <span className="font-mono">{response.inline_labels_invalid.join(', ')}</span>
                </div>
              )}

              <div className="pt-4 border-t border-[#E4E7EC] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Verified citations ({response.citations.length})
                  </h2>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">
                    accuracy {(response.citation_accuracy * 100).toFixed(0)}%
                  </span>
                </div>

                {response.citations.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No verified verbatim citations were returned for this response.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5">
                    {response.citations.map((cit) => {
                      const isActive = activeCitationId === cit.id;
                      return (
                        <button
                          key={cit.id}
                          type="button"
                          onClick={() => focusCitation(cit.label)}
                          className={`w-full text-left rounded-md border p-3.5 transition-colors cursor-pointer space-y-2 ${
                            isActive
                              ? 'border-[#0F766E] bg-[#F0FDFA]/60'
                              : 'border-[#E4E7EC] bg-slate-50/50 hover:border-teal-200 hover:bg-white'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono font-semibold text-[#0F766E] bg-[#F0FDFA] border border-teal-200 rounded px-1.5 py-0.5">
                                {cit.label}
                              </span>
                              <FileText className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                              <span className="font-medium text-[#0F172A] truncate">
                                {cit.source}
                              </span>
                              {cit.page !== undefined && (
                                <span className="text-slate-500 font-mono shrink-0">
                                  p.{cit.page}
                                </span>
                              )}
                              {cit.section && (
                                <span className="text-slate-500 truncate hidden sm:inline">
                                  · {cit.section}
                                </span>
                              )}
                            </div>
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-mono shrink-0">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {cit.match_type}
                            </span>
                          </div>
                          <blockquote className="border-l-2 border-[#0F766E]/50 pl-3 text-[13px] leading-relaxed text-slate-700 italic">
                            “{cit.matched_text}”
                          </blockquote>
                        </button>
                      );
                    })}
                  </div>
                )}

                {response.rejected_citations.length > 0 && (
                  <div className="pt-2 space-y-1.5">
                    <div className="text-xs font-medium text-amber-800">
                      Rejected unverified claims ({response.rejected_citations.length})
                    </div>
                    {response.rejected_citations.map((rej, idx) => (
                      <div
                        key={idx}
                        className="rounded-md border border-amber-200 bg-amber-50/60 px-3 py-2 text-xs text-amber-900 flex flex-wrap justify-between gap-2"
                      >
                        <span className="italic truncate max-w-xl">
                          “{rej.quote || '(empty quote)'}”
                        </span>
                        <span className="font-mono">{rej.reason}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          {showTrace && (
            <section className="rounded-lg border border-[#E4E7EC] bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#0F172A]">
                    Retrieval &amp; verification trace
                  </h2>
                  <p className="text-xs text-slate-500">
                    {response.retrieval_trace.candidate_count} fused candidates · RRF k=
                    {response.retrieval_trace.rrf_k} · reranker{' '}
                    {response.retrieval_trace.reranker.used
                      ? 'active'
                      : response.retrieval_trace.reranker.fallback
                        ? 'failed (RRF fallback)'
                        : 'off'}
                  </p>
                </div>
                <span className="font-mono text-xs text-slate-500">
                  model: {response.model}
                </span>
              </div>

              <div className="space-y-3">
                {response.retrieval_trace.chunks.map((chunk) => {
                  const highlight =
                    activeCitation?.chunk_id === chunk.chunk_id
                      ? activeCitation
                      : response.citations.find((c) => c.chunk_id === chunk.chunk_id);
                  const isFocused = activeCitation?.chunk_id === chunk.chunk_id;
                  return (
                    <article
                      key={chunk.chunk_id}
                      id={`trace-chunk-${chunk.chunk_id}`}
                      className={`rounded-md border p-4 space-y-2.5 transition-colors ${
                        isFocused
                          ? 'border-[#0F766E] bg-[#F0FDFA]/40'
                          : 'border-[#E4E7EC] bg-slate-50/40'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span className="font-mono font-semibold text-[#0F172A]">
                              [{chunk.label}]
                            </span>
                            <span className="truncate">{chunk.source}</span>
                            {chunk.page !== undefined && (
                              <span className="font-mono">p.{chunk.page}</span>
                            )}
                            <span className="font-mono text-slate-400">{chunk.chunk_id}</span>
                          </div>
                          <div className="text-sm font-medium text-[#0F172A]">{chunk.title}</div>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 text-right font-mono text-[11px] text-slate-600 tabular-nums">
                          <span>RRF {chunk.score_fusion.toFixed(4)}</span>
                          <span>Dense {chunk.score_dense?.toFixed(3) ?? '—'}</span>
                          <span>BM25 {chunk.score_bm25?.toFixed(2) ?? '—'}</span>
                          <span>Rerank {chunk.score_rerank?.toFixed(3) ?? '—'}</span>
                        </div>
                      </div>
                      <p className="text-[13px] leading-relaxed text-slate-700">
                        {renderHighlightedChunk(chunk.text, highlight)}
                      </p>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {history.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="text-xs font-medium text-slate-500">Recent questions</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {history.map((item) => (
              <button
                key={item.query}
                type="button"
                onClick={() => void executeQuery(item.query)}
                className="flex items-center justify-between gap-3 rounded-md border border-[#E4E7EC] bg-white px-3.5 py-2.5 text-left hover:border-teal-200 transition-colors cursor-pointer"
              >
                <span className="text-xs text-slate-700 truncate">{item.query}</span>
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                  {item.verified} cit · {item.totalMs}ms
                  <ArrowUpRight className="h-3 w-3 text-slate-400" />
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
