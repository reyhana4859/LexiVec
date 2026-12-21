import { useEffect, useRef, useState } from 'react';
import {
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  deleteDocument,
  embedPendingChunks,
  fetchChunks,
  fetchSamples,
  ingestRawText,
  ingestSamples,
  reembedDocument,
  uploadDocuments,
} from '../api';
import type {
  AppConfig,
  CorpusStats,
  DocumentChunk,
  RagDocument,
  SampleDocInfo,
} from '../types';

interface IngestChunksViewProps {
  config: AppConfig | null;
  documents: RagDocument[];
  corpus: CorpusStats;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

type IngestTab = 'samples' | 'upload' | 'paste';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function IngestChunksView({
  config,
  documents,
  corpus,
  onRefresh,
  onNotify,
}: IngestChunksViewProps) {
  const [tab, setTab] = useState<IngestTab>('samples');
  const [samples, setSamples] = useState<SampleDocInfo[]>([]);
  const [selectedSampleIds, setSelectedSampleIds] = useState<string[]>([
    'runbook-md',
    'incident-txt',
    'api-errors-md',
  ]);
  const [loadingSamples, setLoadingSamples] = useState(false);

  // Chunking parameters
  const [chunkSize, setChunkSize] = useState(config?.ingestion.chunk_size_chars ?? 900);
  const [chunkOverlap, setChunkOverlap] = useState(config?.ingestion.chunk_overlap_chars ?? 150);
  const [preserveHeadings, setPreserveHeadings] = useState(
    config?.ingestion.preserve_headings ?? true,
  );
  const [autoEmbed, setAutoEmbed] = useState(true);

  // Upload & paste state
  const [dragging, setDragging] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteFormat, setPasteFormat] = useState<'md' | 'txt'>('md');
  const [pasteContent, setPasteContent] = useState('');

  // Busy states
  const [ingesting, setIngesting] = useState(false);
  const [embeddingPending, setEmbeddingPending] = useState(false);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);

  // Chunk explorer state
  const [chunks, setChunks] = useState<DocumentChunk[]>([]);
  const [chunkTotal, setChunkTotal] = useState(0);
  const [chunkDocFilter, setChunkDocFilter] = useState('');
  const [chunkQuery, setChunkQuery] = useState('');
  const [loadingChunks, setLoadingChunks] = useState(false);
  const [highlightOverlap, setHighlightOverlap] = useState(true);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadSamples = async () => {
    setLoadingSamples(true);
    try {
      const list = await fetchSamples();
      setSamples(list);
    } catch {
      // silent fallback
    } finally {
      setLoadingSamples(false);
    }
  };

  const loadChunks = async (docId = chunkDocFilter, q = chunkQuery) => {
    setLoadingChunks(true);
    try {
      const res = await fetchChunks({ docId: docId || undefined, q: q || undefined });
      setChunks(res.chunks);
      setChunkTotal(res.total);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load chunks.', 'error');
    } finally {
      setLoadingChunks(false);
    }
  };

  useEffect(() => {
    void loadSamples();
  }, [documents.length]);

  useEffect(() => {
    void loadChunks(chunkDocFilter, chunkQuery);
  }, [chunkDocFilter, documents.length]);

  const handleToggleSample = (id: string) => {
    setSelectedSampleIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleIngestSamples = async () => {
    if (selectedSampleIds.length === 0) {
      onNotify('Select at least one sample document to ingest.', 'info');
      return;
    }
    setIngesting(true);
    try {
      const res = await ingestSamples({
        ids: selectedSampleIds,
        auto_embed: autoEmbed,
        chunk_size_chars: chunkSize,
        chunk_overlap_chars: Math.min(chunkOverlap, chunkSize - 50),
      });
      const embedErrors = res.ingested.filter((r) => r.embedding_status === 'error');
      const totalNewChunks = res.ingested.reduce((sum, r) => sum + r.chunk_count, 0);
      await onRefresh();
      await loadSamples();
      await loadChunks();

      if (embedErrors.length > 0) {
        onNotify(
          `Ingested ${res.ingested.length} docs (${totalNewChunks} chunks). Embedding failed: ${embedErrors[0].embedding_error}`,
          'error',
        );
      } else {
        onNotify(
          `Ingested ${res.ingested.length} docs into ${totalNewChunks} coherent chunks${autoEmbed ? ' and generated embeddings' : ''}.`,
          'success',
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sample ingestion failed.', 'error');
    } finally {
      setIngesting(false);
    }
  };

  const handleFilesSelected = (incoming: FileList | null) => {
    if (!incoming) return;
    const valid: File[] = [];
    const rejected: string[] = [];
    for (const file of Array.from(incoming)) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.pdf') || lower.endsWith('.md') || lower.endsWith('.txt')) {
        valid.push(file);
      } else {
        rejected.push(file.name);
      }
    }
    if (rejected.length > 0) {
      onNotify(`Skipped unsupported files: ${rejected.join(', ')}. Use PDF, MD, or TXT.`, 'error');
    }
    setPendingFiles((prev) => [...prev, ...valid].slice(0, 10));
  };

  const handleUploadSubmit = async () => {
    if (pendingFiles.length === 0) return;
    setIngesting(true);
    try {
      const res = await uploadDocuments(pendingFiles, {
        chunkSize,
        chunkOverlap: Math.min(chunkOverlap, chunkSize - 50),
        preserveHeadings,
        autoEmbed,
      });
      setPendingFiles([]);
      await onRefresh();
      await loadChunks();
      if (res.errors.length > 0) {
        onNotify(
          `Ingested ${res.ingested.length} files; ${res.errors.length} failed (${res.errors[0].error}).`,
          'error',
        );
      } else {
        const totalChunks = res.ingested.reduce((s, r) => s + r.chunk_count, 0);
        onNotify(
          `Uploaded ${res.ingested.length} file${res.ingested.length === 1 ? '' : 's'} into ${totalChunks} chunks.`,
          'success',
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setIngesting(false);
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteContent.trim()) {
      onNotify('Paste Markdown or plain text content first.', 'info');
      return;
    }
    setIngesting(true);
    try {
      const res = await ingestRawText({
        title: pasteTitle.trim() || 'Internal Note',
        content: pasteContent,
        format: pasteFormat,
        chunk_size_chars: chunkSize,
        chunk_overlap_chars: Math.min(chunkOverlap, chunkSize - 50),
        auto_embed: autoEmbed,
      });
      setPasteTitle('');
      setPasteContent('');
      await onRefresh();
      await loadChunks();
      if (res.embedding_status === 'error') {
        onNotify(
          `Chunked ${res.chunk_count} pieces, but embedding failed: ${res.embedding_error}`,
          'error',
        );
      } else {
        onNotify(
          `Ingested "${res.document.filename}" into ${res.chunk_count} chunks.`,
          'success',
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Text ingestion failed.', 'error');
    } finally {
      setIngesting(false);
    }
  };

  const handleEmbedPending = async () => {
    setEmbeddingPending(true);
    try {
      const res = await embedPendingChunks();
      await onRefresh();
      await loadChunks();
      onNotify(`Embedded ${res.embedded} chunks into the vector store.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Embedding failed.', 'error');
    } finally {
      setEmbeddingPending(false);
    }
  };

  const handleReembedDoc = async (docId: string, filename: string) => {
    setBusyDocId(docId);
    try {
      const res = await reembedDocument(docId);
      await onRefresh();
      await loadChunks();
      onNotify(`Re-embedded ${res.embedded} chunks for ${filename}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Re-embedding failed.', 'error');
    } finally {
      setBusyDocId(null);
    }
  };

  const handleDeleteDoc = async (docId: string, filename: string) => {
    setBusyDocId(docId);
    try {
      const res = await deleteDocument(docId);
      if (chunkDocFilter === docId) setChunkDocFilter('');
      await onRefresh();
      await loadSamples();
      await loadChunks(chunkDocFilter === docId ? '' : chunkDocFilter, chunkQuery);
      onNotify(
        `Removed ${filename} (${res.deleted_chunks} chunks, ${res.deleted_vectors} vectors).`,
        'info',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed.', 'error');
    } finally {
      setBusyDocId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="font-display text-[28px] sm:text-[32px] font-semibold tracking-tight text-[#0F172A] leading-tight">
            Ingestion &amp; chunking
          </h1>
          <p className="text-[15px] text-slate-600 max-w-2xl leading-relaxed">
            Load PDF, Markdown, or plain text documents using recursive semantic chunking with
            overlap and preserved page/section metadata.
          </p>
        </div>

        {corpus.pending_chunk_count > 0 && (
          <button
            type="button"
            disabled={embeddingPending}
            onClick={() => void handleEmbedPending()}
            className="h-10 px-4 inline-flex items-center gap-2 rounded-md bg-[#0F766E] text-sm font-medium text-white hover:bg-[#115E59] transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {embeddingPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            Embed Pending ({corpus.pending_chunk_count})
          </button>
        )}
      </div>

      {/* Ingestion Panel */}
      <section className="rounded-lg border border-[#E4E7EC] bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E7EC] px-5 py-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md" role="tablist">
            {(
              [
                { id: 'samples', label: 'Sample Library' },
                { id: 'upload', label: 'Upload Files' },
                { id: 'paste', label: 'Paste Text' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tab === item.id
                    ? 'bg-white text-[#0F172A] shadow-sm'
                    : 'text-slate-600 hover:text-[#0F172A]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
            <label className="flex items-center gap-2">
              <span>Size</span>
              <input
                type="number"
                min={200}
                max={4000}
                step={50}
                value={chunkSize}
                onChange={(e) => {
                  const val = Math.max(200, Math.min(4000, Number(e.target.value) || 900));
                  setChunkSize(val);
                  if (chunkOverlap >= val) setChunkOverlap(Math.max(0, val - 50));
                }}
                className="w-20 h-8 rounded border border-[#D0D5DD] px-2 font-mono text-xs text-[#0F172A] tabular-nums"
              />
            </label>
            <label className="flex items-center gap-2">
              <span>Overlap</span>
              <input
                type="number"
                min={0}
                max={Math.max(0, chunkSize - 50)}
                step={25}
                value={chunkOverlap}
                onChange={(e) => {
                  const val = Math.max(
                    0,
                    Math.min(chunkSize - 50, Number(e.target.value) || 0),
                  );
                  setChunkOverlap(val);
                }}
                className="w-16 h-8 rounded border border-[#D0D5DD] px-2 font-mono text-xs text-[#0F172A] tabular-nums"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={preserveHeadings}
                onChange={(e) => setPreserveHeadings(e.target.checked)}
                className="accent-[#0F766E] rounded"
              />
              <span>Keep headings</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoEmbed}
                onChange={(e) => setAutoEmbed(e.target.checked)}
                className="accent-[#0F766E] rounded"
              />
              <span>Embed on ingest</span>
            </label>
          </div>
        </div>

        <div className="p-5 sm:p-6">
          {tab === 'samples' && (
            <div className="space-y-4">
              {loadingSamples && samples.length === 0 ? (
                <div className="text-sm text-slate-500">Loading sample catalog...</div>
              ) : (
                <div className="divide-y divide-[#E4E7EC] border border-[#E4E7EC] rounded-md">
                  {samples.map((sample) => {
                    const checked = selectedSampleIds.includes(sample.id);
                    return (
                      <label
                        key={sample.id}
                        className="flex items-start gap-3.5 px-4 py-3.5 hover:bg-slate-50/80 transition-colors cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleSample(sample.id)}
                          className="mt-1 accent-[#0F766E] shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="text-sm font-medium text-[#0F172A]">
                              {sample.title}
                            </span>
                            {sample.already_ingested && (
                              <span className="text-xs font-medium text-[#0F766E]">
                                · Indexed
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600">{sample.description}</p>
                          <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500 font-mono pt-0.5">
                            <span>{sample.category}</span>
                            <span aria-hidden="true">·</span>
                            <span>{sample.extension}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{formatBytes(sample.byte_size)}</span>
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-xs text-slate-500">
                  {selectedSampleIds.length} selected · Recursive splitter targets {chunkSize} chars
                  with {chunkOverlap} char overlap
                </span>
                <button
                  type="button"
                  disabled={ingesting || selectedSampleIds.length === 0}
                  onClick={() => void handleIngestSamples()}
                  className="h-10 px-5 inline-flex items-center gap-2 rounded-md bg-[#0F766E] text-sm font-medium text-white hover:bg-[#115E59] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {ingesting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {ingesting ? 'Ingesting...' : `Ingest Selected (${selectedSampleIds.length})`}
                </button>
              </div>
            </div>
          )}

          {tab === 'upload' && (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  handleFilesSelected(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`rounded-md border border-dashed px-6 py-10 text-center transition-colors cursor-pointer ${
                  dragging
                    ? 'border-[#0F766E] bg-[#F0FDFA]'
                    : 'border-[#D0D5DD] hover:border-slate-400 bg-slate-50/50'
                }`}
              >
                <Upload className="mx-auto h-6 w-6 text-slate-400 mb-2.5" />
                <p className="text-sm font-medium text-[#0F172A]">
                  Drop PDF, Markdown, or TXT files here, or click to browse
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Up to 10 files per batch · Max {config?.server.max_upload_mb ?? 15} MB each
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.md,.txt,application/pdf,text/markdown,text/plain"
                  onChange={(e) => handleFilesSelected(e.target.files)}
                  className="hidden"
                />
              </div>

              {pendingFiles.length > 0 && (
                <div className="space-y-3">
                  <div className="divide-y divide-[#E4E7EC] border border-[#E4E7EC] rounded-md">
                    {pendingFiles.map((file, idx) => (
                      <div
                        key={`${file.name}-${idx}`}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileText className="h-4 w-4 text-slate-400 shrink-0" />
                          <span className="truncate text-[#0F172A]">{file.name}</span>
                          <span className="text-xs font-mono text-slate-500 tabular-nums shrink-0">
                            {formatBytes(file.size)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingFiles((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-xs text-slate-500 hover:text-red-700 cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={ingesting}
                      onClick={() => void handleUploadSubmit()}
                      className="h-10 px-5 inline-flex items-center gap-2 rounded-md bg-[#0F766E] text-sm font-medium text-white hover:bg-[#115E59] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      {ingesting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                      {ingesting
                        ? 'Processing...'
                        : `Ingest ${pendingFiles.length} File${pendingFiles.length === 1 ? '' : 's'}`}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'paste' && (
            <form onSubmit={(e) => void handlePasteSubmit(e)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <input
                  type="text"
                  value={pasteTitle}
                  onChange={(e) => setPasteTitle(e.target.value)}
                  placeholder="Document title (e.g., On-call checklist)"
                  className="sm:col-span-3 h-10 rounded-md border border-[#D0D5DD] px-3 text-sm text-[#0F172A] focus:border-[#0F766E] focus:outline-none"
                />
                <select
                  value={pasteFormat}
                  onChange={(e) => setPasteFormat(e.target.value as 'md' | 'txt')}
                  className="h-10 rounded-md border border-[#D0D5DD] bg-white px-3 text-sm text-[#0F172A] focus:border-[#0F766E] focus:outline-none"
                >
                  <option value="md">Markdown (.md)</option>
                  <option value="txt">Plain Text (.txt)</option>
                </select>
              </div>
              <textarea
                rows={6}
                value={pasteContent}
                onChange={(e) => setPasteContent(e.target.value)}
                placeholder="Paste headings, runbook steps, or policy prose..."
                className="w-full rounded-md border border-[#D0D5DD] p-3 font-mono text-xs text-[#0F172A] leading-relaxed focus:border-[#0F766E] focus:outline-none"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={ingesting || !pasteContent.trim()}
                  className="h-10 px-5 inline-flex items-center gap-2 rounded-md bg-[#0F766E] text-sm font-medium text-white hover:bg-[#115E59] transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {ingesting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {ingesting ? 'Chunking...' : 'Ingest Text'}
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* Indexed Documents Table */}
      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-[#0F172A]">
            Indexed documents
          </h2>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {documents.length} docs · {corpus.chunk_count} chunks · {corpus.total_tokens.toLocaleString()} est. tokens
          </span>
        </div>

        <div className="rounded-lg border border-[#E4E7EC] bg-white overflow-x-auto">
          {documents.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No documents ingested yet. Pick sample files above or upload a PDF, Markdown, or TXT file.
            </div>
          ) : (
            <table className="w-full text-left border-collapse min-w-[680px]">
              <thead>
                <tr className="border-b border-[#E4E7EC] text-xs font-medium text-slate-500">
                  <th className="py-3 px-5">Document</th>
                  <th className="py-3 px-3">Format</th>
                  <th className="py-3 px-3 text-right">Chunks</th>
                  <th className="py-3 px-3 text-right">Embedded</th>
                  <th className="py-3 px-3 text-right">Size / Overlap</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E7EC] text-sm">
                {documents.map((doc) => {
                  const isBusy = busyDocId === doc.id;
                  const fullyEmbedded =
                    doc.chunk_count > 0 && doc.embedded_count === doc.chunk_count;
                  return (
                    <tr key={doc.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-5">
                        <button
                          type="button"
                          onClick={() => setChunkDocFilter(doc.id)}
                          className="text-left group cursor-pointer"
                        >
                          <div className="font-medium text-[#0F172A] group-hover:text-[#0F766E] transition-colors">
                            {doc.title}
                          </div>
                          <div className="text-xs font-mono text-slate-500">
                            {doc.filename}
                            {doc.page_count ? ` · ${doc.page_count}p` : ''}
                          </div>
                        </button>
                      </td>
                      <td className="py-3.5 px-3 font-mono text-xs text-slate-600">
                        {doc.extension}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-xs text-[#0F172A] tabular-nums">
                        {doc.chunk_count}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-xs tabular-nums">
                        <span className={fullyEmbedded ? 'text-[#15803D]' : 'text-amber-700'}>
                          {doc.embedded_count}/{doc.chunk_count}
                        </span>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-xs text-slate-600 tabular-nums">
                        {doc.chunk_size_used} / {doc.chunk_overlap_used}
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleReembedDoc(doc.id, doc.filename)}
                            className="text-xs font-medium text-slate-600 hover:text-[#0F766E] disabled:opacity-40 cursor-pointer whitespace-nowrap"
                          >
                            {isBusy ? 'Working…' : fullyEmbedded ? 'Re-embed' : 'Embed'}
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteDoc(doc.id, doc.filename)}
                            aria-label={`Delete ${doc.filename}`}
                            className="text-slate-400 hover:text-red-700 disabled:opacity-40 transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Chunk Explorer */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 className="font-display text-lg font-semibold text-[#0F172A]">
              Chunk explorer
            </h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {chunkTotal} showing
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={chunkQuery}
                onChange={(e) => setChunkQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadChunks(chunkDocFilter, chunkQuery);
                }}
                placeholder="Filter chunk text..."
                className="h-9 w-48 rounded-md border border-[#D0D5DD] bg-white pl-8 pr-3 text-xs text-[#0F172A] focus:border-[#0F766E] focus:outline-none"
              />
            </div>

            <select
              value={chunkDocFilter}
              onChange={(e) => setChunkDocFilter(e.target.value)}
              className="h-9 rounded-md border border-[#D0D5DD] bg-white px-2.5 text-xs text-[#0F172A] focus:border-[#0F766E] focus:outline-none max-w-[220px]"
            >
              <option value="">All documents</option>
              {documents.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.filename}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none pl-1">
              <input
                type="checkbox"
                checked={highlightOverlap}
                onChange={(e) => setHighlightOverlap(e.target.checked)}
                className="accent-[#0F766E]"
              />
              <span>Mark overlap</span>
            </label>
          </div>
        </div>

        <div className="rounded-lg border border-[#E4E7EC] bg-white divide-y divide-[#E4E7EC]">
          {loadingChunks ? (
            <div className="p-6 text-sm text-slate-500 flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading chunks...
            </div>
          ) : chunks.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No chunks match the current filter.
            </div>
          ) : (
            chunks.map((chunk) => {
              const headingOffset =
                typeof chunk.metadata?.heading_prefix_chars === 'number'
                  ? chunk.metadata.heading_prefix_chars
                  : 0;
              const overlapEnd = headingOffset + chunk.overlap_prefix_chars;
              const showOverlap =
                highlightOverlap &&
                chunk.overlap_prefix_chars > 0 &&
                overlapEnd < chunk.text.length;
              const headingHead = showOverlap ? chunk.text.slice(0, headingOffset) : '';
              const overlapHead = showOverlap
                ? chunk.text.slice(headingOffset, overlapEnd)
                : '';
              const mainBody = showOverlap ? chunk.text.slice(overlapEnd) : chunk.text;

              return (
                <div key={chunk.id} className="p-4 sm:p-5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                        {chunk.chunk_index + 1}/{chunk.total_chunks}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-800">{chunk.source}</span>
                      {chunk.page !== undefined ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">page {chunk.page}</span>
                        </>
                      ) : null}
                      {chunk.section ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate max-w-[260px]">{chunk.section}</span>
                        </>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-x-2 font-mono text-[11px] tabular-nums">
                      <span>{chunk.char_count} chars</span>
                      <span aria-hidden="true">·</span>
                      <span>{chunk.token_count} tok</span>
                      {chunk.overlap_prefix_chars > 0 ? (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700">
                            {chunk.overlap_prefix_chars} overlap
                          </span>
                        </>
                      ) : null}
                      <span aria-hidden="true">·</span>
                      <span className={chunk.embedded ? 'text-[#15803D]' : 'text-slate-500'}>
                        {chunk.embedded ? `embedded (${chunk.embedding_dim}d)` : 'pending'}
                      </span>
                    </div>
                  </div>
                  <p className="text-[13px] text-slate-700 leading-relaxed whitespace-pre-line font-sans">
                    {showOverlap ? (
                      <>
                        {headingHead ? <span>{headingHead}</span> : null}
                        <mark className="bg-amber-50 text-amber-900 rounded-[2px] px-0.5">
                          {overlapHead}
                        </mark>
                        <span>{mainBody}</span>
                      </>
                    ) : (
                      chunk.text
                    )}
                  </p>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
