import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { getConfig, getRawYaml, updateConfig } from '../config.ts';
import { chunkDocument } from '../ingestion/chunker.ts';
import { embedManyTexts, isEmbeddingConfigured } from '../ingestion/embedder.ts';
import { loadDocumentFromBuffer } from '../ingestion/loaders.ts';
import { createLogger, getRecentLogs } from '../logger.ts';
import type { DocumentChunk, LogLevel, RagDocument, SampleDocInfo, VectorRecord } from '../models.ts';
import { runDenseSearch } from '../retrieval/dense.ts';
import { runHybridSearch } from '../retrieval/hybrid.ts';
import { bm25Index } from '../retrieval/bm25.ts';
import { metadataStore } from '../store/metadata_store.ts';
import { vectorStore } from '../store/vector_store.ts';

const log = createLogger('api');
const ROOT_DIR = process.cwd();
const SAMPLE_DIR = path.resolve(ROOT_DIR, 'data', 'sample_docs');
const ATTACHED_PDF_DIR = path.resolve(ROOT_DIR, 'public', 'assets', 'aistudio');

const SAMPLE_CATALOG: Array<{
  id: string;
  baseDir: 'sample' | 'attached';
  filename: string;
  title: string;
  category: string;
  description: string;
}> = [
  {
    id: 'runbook-md',
    baseDir: 'sample',
    filename: 'engineering_runbook.md',
    title: 'Payments Platform Engineering Runbook',
    category: 'Internal Runbook',
    description: 'Database pool saturation mitigation, canary rollbacks, and regional failover steps.',
  },
  {
    id: 'incident-txt',
    baseDir: 'sample',
    filename: 'incident_response_policy.txt',
    title: 'Internal Incident Response & Security Policy',
    category: 'Security Policy',
    description: 'SEV-1/2/3 response SLAs, on-call rotation, breach notices, and postmortem deadlines.',
  },
  {
    id: 'api-errors-md',
    baseDir: 'sample',
    filename: 'api_error_reference.md',
    title: 'Merchant API Error Codes & Rate Limit Guide',
    category: 'API Reference',
    description: 'Structured error codes (ERR-4018, ERR-4291, ERR-5034, ERR-5092) and retry rules.',
  },
  {
    id: 'rag-blueprint-pdf',
    baseDir: 'attached',
    filename: 'RAG_Pipeline_Complete_Build_Blueprint_23f29559.pdf',
    title: 'RAG Pipeline Complete Build Blueprint (PDF)',
    category: 'Attached PDF',
    description: 'Your 6-page architecture blueprint extracted page-by-page using unpdf.',
  },
  {
    id: 'rag-phases-pdf',
    baseDir: 'attached',
    filename: 'RAG_Pipeline_Phase_Wise_Build_Process_9800958d.pdf',
    title: 'RAG Pipeline Phase-Wise Build Process (PDF)',
    category: 'Attached PDF',
    description: 'Your 4-page phase-wise implementation roadmap extracted page-by-page.',
  },
];

function resolveSamplePath(item: (typeof SAMPLE_CATALOG)[number]): string | null {
  const baseDir = item.baseDir === 'sample' ? SAMPLE_DIR : ATTACHED_PDF_DIR;
  const resolved = path.resolve(baseDir, path.basename(item.filename));
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  if (!fs.existsSync(resolved)) return null;
  return resolved;
}

function makeDocId(filename: string): string {
  const slug = path
    .basename(filename, path.extname(filename))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${slug || 'doc'}-${suffix}`;
}

async function embedChunksAndPersist(chunks: DocumentChunk[]): Promise<{
  embedded: number;
  dim: number | null;
  model: string;
}> {
  if (chunks.length === 0) {
    return { embedded: 0, dim: null, model: getConfig().embeddings.model };
  }
  const embeddings = await embedManyTexts(chunks.map((c) => c.text));
  const now = new Date().toISOString();

  const vectorRecords: VectorRecord[] = chunks.map((chunk, idx) => ({
    chunk_id: chunk.id,
    doc_id: chunk.doc_id,
    model: embeddings[idx].model,
    dim: embeddings[idx].dim,
    norm: embeddings[idx].norm,
    values: embeddings[idx].values,
    updated_at: now,
  }));

  vectorStore.upsert(vectorRecords);
  metadataStore.markChunksEmbedded(
    chunks.map((chunk, idx) => ({
      chunk_id: chunk.id,
      model: embeddings[idx].model,
      dim: embeddings[idx].dim,
    })),
  );

  return {
    embedded: chunks.length,
    dim: embeddings[0]?.dim ?? null,
    model: embeddings[0]?.model ?? getConfig().embeddings.model,
  };
}

async function ingestBuffer(params: {
  filename: string;
  buffer: Buffer;
  mimeType?: string;
  sourcePath: string;
  chunkSize?: number;
  chunkOverlap?: number;
  preserveHeadings?: boolean;
  autoEmbed?: boolean;
  extraMeta?: Record<string, string | number | boolean>;
}): Promise<{
  document: RagDocument;
  chunks: DocumentChunk[];
  embedding_status: 'embedded' | 'pending' | 'error';
  embedding_error?: string;
}> {
  const cfg = getConfig();
  const chunkSize = Math.max(
    200,
    Math.min(4000, Math.round(params.chunkSize ?? cfg.ingestion.chunk_size_chars)),
  );
  const chunkOverlap = Math.max(
    0,
    Math.min(chunkSize - 1, Math.round(params.chunkOverlap ?? cfg.ingestion.chunk_overlap_chars)),
  );
  const preserveHeadings = params.preserveHeadings ?? cfg.ingestion.preserve_headings;

  const loaded = await loadDocumentFromBuffer(
    params.filename,
    params.buffer,
    params.mimeType,
    params.extraMeta,
  );

  const docId = makeDocId(loaded.filename);
  const chunks = chunkDocument(docId, loaded, {
    chunkSizeChars: chunkSize,
    chunkOverlapChars: chunkOverlap,
    minChunkChars: cfg.ingestion.min_chunk_chars,
    preserveHeadings,
  });

  const doc: RagDocument = {
    id: docId,
    source_path: params.sourcePath,
    filename: loaded.filename,
    title: loaded.title,
    mime_type: loaded.mime_type,
    extension: loaded.extension,
    byte_size: loaded.byte_size,
    page_count: loaded.page_count,
    chunk_count: chunks.length,
    embedded_count: 0,
    chunk_size_used: chunkSize,
    chunk_overlap_used: chunkOverlap,
    uploaded_at: new Date().toISOString(),
    metadata: loaded.metadata,
  };

  metadataStore.upsertDocumentWithChunks(doc, chunks);
  bm25Index.rebuild(metadataStore.listChunks());

  const shouldEmbed = params.autoEmbed !== false;
  if (!shouldEmbed) {
    return {
      document: doc,
      chunks,
      embedding_status: 'pending',
    };
  }

  try {
    await embedChunksAndPersist(chunks);
    const updatedDoc = metadataStore.getDocument(docId) ?? doc;
    const updatedChunks = metadataStore.listChunks({ docId });
    return {
      document: updatedDoc,
      chunks: updatedChunks,
      embedding_status: 'embedded',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn('Document ingested and chunked, but embedding failed', {
      doc_id: docId,
      error: message,
    });
    return {
      document: doc,
      chunks,
      embedding_status: 'error',
      embedding_error: message,
    };
  }
}

export function createApiRouter() {
  const router = express.Router();
  bm25Index.rebuild(metadataStore.listChunks());

  const maxUploadBytes = getConfig().server.max_upload_mb * 1024 * 1024;
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxUploadBytes,
      files: 10,
    },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (['.pdf', '.md', '.txt'].includes(ext)) {
        cb(null, true);
      } else {
        cb(new Error(`Unsupported file type "${ext || 'unknown'}". Allowed: .pdf, .md, .txt`));
      }
    },
  });

  // Phase 0: Health check
  router.get('/health', (_req, res) => {
    const cfg = getConfig();
    const metaStats = metadataStore.getStats();
    const vecStats = vectorStore.getStats();
    res.json({
      status: 'ok',
      app: cfg.app.name,
      phase_active: cfg.app.phase_active,
      uptime_seconds: Math.round(process.uptime()),
      node_version: process.version,
      config_loaded: true,
      embeddings_ready: isEmbeddingConfigured(),
      embedding_model: cfg.embeddings.model,
      vector_store: {
        backend: cfg.vector_store.backend,
        metric: cfg.vector_store.similarity_metric,
        vector_count: vecStats.vector_count,
        dimensions: vecStats.dimensions,
        storage_bytes: vecStats.storage_bytes,
      },
      corpus: metaStats,
      timestamp: new Date().toISOString(),
    });
  });

  // Phase 0: Config viewer & updater
  router.get('/config', (_req, res) => {
    res.json({
      config: getConfig(),
      raw_yaml: getRawYaml(),
    });
  });

  router.put('/config', (req, res) => {
    try {
      const updated = updateConfig(req.body ?? {});
      res.json({
        config: updated,
        raw_yaml: getRawYaml(),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid configuration payload',
      });
    }
  });

  // Phase 0: Structured server logs
  router.get('/logs', (req, res) => {
    const limit = Number(req.query.limit ?? 80);
    const levelParam = typeof req.query.level === 'string' ? req.query.level : undefined;
    const validLevels: LogLevel[] = ['debug', 'info', 'warn', 'error'];
    const level =
      levelParam && validLevels.includes(levelParam as LogLevel)
        ? (levelParam as LogLevel)
        : undefined;
    res.json({
      logs: getRecentLogs(Number.isFinite(limit) ? limit : 80, level),
    });
  });

  // Phase 1: Available sample docs (company docs + attached blueprint PDFs)
  router.get('/samples', (_req, res) => {
    const samples: SampleDocInfo[] = [];
    for (const item of SAMPLE_CATALOG) {
      const filePath = resolveSamplePath(item);
      if (!filePath) continue;
      const stat = fs.statSync(filePath);
      samples.push({
        id: item.id,
        filename: item.filename,
        title: item.title,
        extension: path.extname(item.filename).toLowerCase(),
        category: item.category,
        description: item.description,
        byte_size: stat.size,
        already_ingested: metadataStore.hasDocumentByFilename(item.filename),
      });
    }
    res.json({ samples });
  });

  // Phase 1: Ingest selected sample docs
  router.post('/ingest/samples', async (req, res) => {
    try {
      const requestedIds = Array.isArray(req.body?.ids)
        ? (req.body.ids as string[])
        : ['runbook-md', 'incident-txt', 'api-errors-md'];
      const autoEmbed = req.body?.auto_embed !== false;
      const chunkSize = req.body?.chunk_size_chars !== undefined ? Number(req.body.chunk_size_chars) : undefined;
      const chunkOverlap =
        req.body?.chunk_overlap_chars !== undefined ? Number(req.body.chunk_overlap_chars) : undefined;

      const results = [];
      for (const id of requestedIds) {
        const entry = SAMPLE_CATALOG.find((s) => s.id === id);
        if (!entry) continue;
        const resolvedPath = resolveSamplePath(entry);
        if (!resolvedPath) continue;
        const buffer = fs.readFileSync(resolvedPath);
        const ext = path.extname(entry.filename).toLowerCase();
        const mimeType =
          ext === '.pdf' ? 'application/pdf' : ext === '.md' ? 'text/markdown' : 'text/plain';

        const outcome = await ingestBuffer({
          filename: entry.filename,
          buffer,
          mimeType,
          sourcePath: `sample:${entry.id}`,
          chunkSize,
          chunkOverlap,
          autoEmbed,
          extraMeta: { category: entry.category, sample_id: entry.id },
        });
        results.push({
          document: outcome.document,
          chunk_count: outcome.chunks.length,
          embedding_status: outcome.embedding_status,
          embedding_error: outcome.embedding_error,
        });
      }

      if (results.length === 0) {
        res.status(404).json({ error: 'No matching sample documents were found.' });
        return;
      }

      res.json({
        ingested: results,
        corpus: metadataStore.getStats(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.error('Sample ingestion failed', { error: message });
      res.status(500).json({ error: message });
    }
  });

  // Phase 1: Upload PDF / MD / TXT files
  router.post('/ingest/upload', (req, res) => {
    upload.array('files', 10)(req, res, async (uploadErr) => {
      if (uploadErr) {
        res.status(400).json({
          error: uploadErr instanceof Error ? uploadErr.message : 'File upload rejected',
        });
        return;
      }

      const files = (req.files as Express.Multer.File[]) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error: 'Please select at least one PDF, Markdown (.md), or TXT file.' });
        return;
      }

      const autoEmbed = req.body?.auto_embed !== 'false';
      const chunkSize = req.body?.chunk_size_chars ? Number(req.body.chunk_size_chars) : undefined;
      const chunkOverlap = req.body?.chunk_overlap_chars
        ? Number(req.body.chunk_overlap_chars)
        : undefined;
      const preserveHeadings = req.body?.preserve_headings !== 'false';

      const ingested = [];
      const errors = [];

      for (const file of files) {
        try {
          const outcome = await ingestBuffer({
            filename: file.originalname,
            buffer: file.buffer,
            mimeType: file.mimetype,
            sourcePath: `upload:${path.basename(file.originalname)}`,
            chunkSize,
            chunkOverlap,
            preserveHeadings,
            autoEmbed,
          });
          ingested.push({
            document: outcome.document,
            chunk_count: outcome.chunks.length,
            embedding_status: outcome.embedding_status,
            embedding_error: outcome.embedding_error,
          });
        } catch (err) {
          errors.push({
            filename: file.originalname,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      res.status(ingested.length > 0 ? 200 : 400).json({
        ingested,
        errors,
        corpus: metadataStore.getStats(),
      });
    });
  });

  // Phase 1: Quick paste raw Markdown or TXT content
  router.post('/ingest/text', async (req, res) => {
    try {
      const rawTitle = String(req.body?.title ?? '').trim();
      const rawContent = String(req.body?.content ?? '');
      const format = req.body?.format === 'txt' ? 'txt' : 'md';
      const autoEmbed = req.body?.auto_embed !== false;
      const chunkSize = req.body?.chunk_size_chars !== undefined ? Number(req.body.chunk_size_chars) : undefined;
      const chunkOverlap =
        req.body?.chunk_overlap_chars !== undefined ? Number(req.body.chunk_overlap_chars) : undefined;

      if (!rawContent.trim()) {
        res.status(400).json({ error: 'Document content cannot be empty.' });
        return;
      }
      if (rawContent.length > 500_000) {
        res.status(400).json({ error: 'Pasted content exceeds 500,000 character limit.' });
        return;
      }

      const safeStem =
        rawTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '')
          .slice(0, 40) || 'pasted_note';
      const filename = `${safeStem}.${format}`;

      const outcome = await ingestBuffer({
        filename,
        buffer: Buffer.from(rawContent, 'utf8'),
        mimeType: format === 'md' ? 'text/markdown' : 'text/plain',
        sourcePath: `paste:${filename}`,
        chunkSize,
        chunkOverlap,
        autoEmbed,
        extraMeta: { input_method: 'paste' },
      });

      res.json({
        document: outcome.document,
        chunk_count: outcome.chunks.length,
        embedding_status: outcome.embedding_status,
        embedding_error: outcome.embedding_error,
        corpus: metadataStore.getStats(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Phase 2: Embed all unembedded chunks
  router.post('/embed/pending', async (_req, res) => {
    try {
      const pending = metadataStore.listChunks().filter((c) => !c.embedded);
      if (pending.length === 0) {
        res.json({ embedded: 0, message: 'All chunks are already embedded.', corpus: metadataStore.getStats() });
        return;
      }
      const outcome = await embedChunksAndPersist(pending);
      res.json({
        ...outcome,
        corpus: metadataStore.getStats(),
        vector_store: vectorStore.getStats(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  });

  // Phase 2: Embed / re-embed specific document
  router.post('/embed/:docId', async (req, res) => {
    try {
      const doc = metadataStore.getDocument(req.params.docId);
      if (!doc) {
        res.status(404).json({ error: 'Document not found.' });
        return;
      }
      const chunks = metadataStore.listChunks({ docId: doc.id });
      const outcome = await embedChunksAndPersist(chunks);
      res.json({
        doc_id: doc.id,
        ...outcome,
        corpus: metadataStore.getStats(),
        vector_store: vectorStore.getStats(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  });

  // Documents CRUD
  router.get('/documents', (_req, res) => {
    res.json({
      documents: metadataStore.listDocuments(),
      corpus: metadataStore.getStats(),
      vector_store: vectorStore.getStats(),
    });
  });

  router.get('/documents/:id', (req, res) => {
    const doc = metadataStore.getDocument(req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const chunks = metadataStore.listChunks({ docId: doc.id });
    res.json({ document: doc, chunks });
  });

  router.delete('/documents/:id', (req, res) => {
    const docId = req.params.id;
    const { deletedDoc, deletedChunks } = metadataStore.deleteDocument(docId);
    if (!deletedDoc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const deletedVectors = vectorStore.deleteByDocId(docId);
    bm25Index.rebuild(metadataStore.listChunks());
    log.info('Deleted document and associated vectors', {
      doc_id: docId,
      filename: deletedDoc.filename,
      deleted_chunks: deletedChunks,
      deleted_vectors: deletedVectors,
    });
    res.json({
      deleted: deletedDoc,
      deleted_chunks: deletedChunks,
      deleted_vectors: deletedVectors,
      corpus: metadataStore.getStats(),
      vector_store: vectorStore.getStats(),
    });
  });

  // Chunks inspection
  router.get('/chunks', (req, res) => {
    const docId = typeof req.query.doc_id === 'string' && req.query.doc_id ? req.query.doc_id : undefined;
    const search = typeof req.query.q === 'string' ? req.query.q : undefined;
    const embeddedOnly = req.query.embedded_only === 'true';
    const chunks = metadataStore.listChunks({ docId, search, embeddedOnly });
    res.json({
      total: chunks.length,
      chunks: chunks.slice(0, 300),
    });
  });

  // Phase 2: Vector store stats & individual embedding inspector
  router.get('/vectors/stats', (_req, res) => {
    res.json({
      ...vectorStore.getStats(),
      corpus: metadataStore.getStats(),
    });
  });

  router.get('/vectors/:chunkId', (req, res) => {
    const rec = vectorStore.getByChunkId(req.params.chunkId);
    if (!rec) {
      res.status(404).json({ error: 'No embedding vector found for this chunk.' });
      return;
    }
    let min = Infinity;
    let max = -Infinity;
    for (const v of rec.values) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    res.json({
      chunk_id: rec.chunk_id,
      doc_id: rec.doc_id,
      model: rec.model,
      dim: rec.dim,
      norm: Number(rec.norm.toFixed(6)),
      min_value: Number(min.toFixed(6)),
      max_value: Number(max.toFixed(6)),
      updated_at: rec.updated_at,
      preview: rec.values.slice(0, 24).map((v) => Number(v.toFixed(5))),
    });
  });

  // Phase 2: Dense Semantic Search
  router.post('/search/dense', async (req, res) => {
    try {
      const query = String(req.body?.query ?? '');
      const topK = req.body?.top_k !== undefined ? Number(req.body.top_k) : undefined;
      const minSimilarity =
        req.body?.min_similarity !== undefined ? Number(req.body.min_similarity) : undefined;
      const docId =
        typeof req.body?.doc_id === 'string' && req.body.doc_id.trim()
          ? req.body.doc_id.trim()
          : undefined;

      const response = await runDenseSearch({
        query,
        topK: Number.isFinite(topK) ? topK : undefined,
        minSimilarity: Number.isFinite(minSimilarity) ? minSimilarity : undefined,
        docId,
      });

      res.json(response);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isBadInput = /cannot be empty|characters or fewer/i.test(message);
      res.status(isBadInput ? 400 : 500).json({ error: message });
    }
  });

  // Phase 3: Sparse keyword retrieval (BM25)
  router.post('/retrieval/keyword', (req, res) => {
    try {
      const query = String(req.body?.query ?? '').trim();
      if (!query) { res.status(400).json({ error: 'Query cannot be empty.' }); return; }
      if (query.length > 2000) { res.status(400).json({ error: 'Query must be 2000 characters or fewer.' }); return; }
      const requestedTopK = req.body?.top_k === undefined ? 6 : Number(req.body.top_k);
      if (!Number.isFinite(requestedTopK)) { res.status(400).json({ error: 'top_k must be a number.' }); return; }
      const topK = Math.max(1, Math.min(25, Math.round(requestedTopK)));
      const docId = typeof req.body?.doc_id === 'string' && req.body.doc_id.trim() ? req.body.doc_id.trim() : undefined;
      const started = performance.now();
      const matches = bm25Index.search(query, { topK, docId });
      const results = matches.flatMap((match) => {
        const chunk = metadataStore.getChunk(match.chunk_id);
        if (!chunk) return [];
        return [{ chunk_id: chunk.id, doc_id: chunk.doc_id, score_bm25: Number(match.score.toFixed(6)), text: chunk.text, source: chunk.source, title: chunk.title, page: chunk.page, section: chunk.section, chunk_index: chunk.chunk_index, token_count: chunk.token_count, char_count: chunk.char_count, metadata: chunk.metadata }];
      }).map((result, index) => ({ rank: index + 1, ...result }));
      res.json({ query, top_k: topK, chunks_searched: metadataStore.listChunks({ docId }).length, search_ms: Number((performance.now() - started).toFixed(2)), results });
    } catch (err) { res.status(500).json({ error: err instanceof Error ? err.message : 'Keyword retrieval failed.' }); }
  });

  // Phase 4: Hybrid dense + BM25 retrieval with RRF and optional cross-encoder reranking
  router.post('/retrieval/hybrid', async (req, res) => {
    try {
      const query = String(req.body?.query ?? '');
      const docId = typeof req.body?.doc_id === 'string' && req.body.doc_id.trim() ? req.body.doc_id.trim() : undefined;
      const response = await runHybridSearch({
        query, docId,
        topK: req.body?.top_k === undefined ? undefined : Number(req.body.top_k),
        candidateCount: req.body?.candidate_count === undefined ? undefined : Number(req.body.candidate_count),
        rrfK: req.body?.rrf_k === undefined ? undefined : Number(req.body.rrf_k),
        rerank: req.body?.rerank === undefined ? undefined : Boolean(req.body.rerank),
        rerankerModel: typeof req.body?.reranker_model === 'string' ? req.body.reranker_model : undefined,
      });
      res.json(response);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isBadInput = /cannot be empty|characters or fewer/i.test(message);
      res.status(isBadInput ? 400 : 500).json({ error: message });
    }
  });

  // Phase 5: Grounded generation with source-verified citations
  router.post('/generate/grounded', async (req, res) => {
    try {
      const query = String(req.body?.query ?? '').trim();
      if (!query) { res.status(400).json({ error: 'Query cannot be empty.' }); return; }
      if (query.length > 2000) { res.status(400).json({ error: 'Query must be 2000 characters or fewer.' }); return; }
      const docId = typeof req.body?.doc_id === 'string' && req.body.doc_id.trim() ? req.body.doc_id.trim() : undefined;
      const retrieval = await runHybridSearch({
        query,
        docId,
        topK: req.body?.top_k === undefined ? undefined : Number(req.body.top_k),
        candidateCount: req.body?.candidate_count === undefined ? undefined : Number(req.body.candidate_count),
        rerank: req.body?.rerank === undefined ? undefined : Boolean(req.body.rerank),
      });
      const retrievedChunks = retrieval.results.flatMap((result) => {
        const chunk = metadataStore.getChunk(result.chunk_id);
        return chunk ? [chunk] : [];
      });
      const { generateGroundedAnswer } = await import('../generation/grounded.ts');
      const grounded = await generateGroundedAnswer(query, retrievedChunks);
      res.json({ query, retrieval, ...grounded });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Grounded generation failed.';
      const isBadInput = /cannot be empty|characters or fewer/i.test(message);
      res.status(isBadInput ? 400 : 502).json({ error: message });
    }
  });

  // Phase 6: Retrieval evaluation dashboard
  router.post('/evaluation/run', async (req, res) => {
    try {
      const split = String(req.body?.split ?? 'test');
      if (!['dev', 'test', 'all'].includes(split)) {
        res.status(400).json({ error: 'Split must be dev, test, or all.' });
        return;
      }

      const datasetPath = path.resolve(ROOT_DIR, 'evaluation', 'questions.json');
      const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8')) as {
        questions: Array<{
          id: string; type: string; split: string;
          question: string; relevant_sources: string[];
        }>;
      };
      const questions = dataset.questions.filter(q => split === 'all' || q.split === split);
      if (!questions.length) {
        res.status(400).json({ error: 'No questions found for this split.' });
        return;
      }

      const methods = ['dense', 'bm25', 'hybrid', 'hybrid_rerank'] as const;
      const records: Array<{
        type: string; method: string; recall: number; mrr: number;
        ndcg: number; latency: number; fallback: boolean;
      }> = [];

      for (const q of questions) {
        const [dense, bm25, hybrid, rerank] = await Promise.all([
          runDenseSearch({ query: q.question, topK: 25, minSimilarity: 0 }),
          Promise.resolve().then(() => {
            const start = performance.now();
            const results = bm25Index.search(q.question, { topK: 25 });
            return {
              results: results.flatMap(item => {
                const chunk = metadataStore.getChunk(item.chunk_id);
                return chunk ? [{ source: chunk.source }] : [];
              }),
              latency: performance.now() - start,
            };
          }),
          runHybridSearch({ query: q.question, candidateCount: 30, topK: 5, rerank: false }),
          runHybridSearch({ query: q.question, candidateCount: 30, topK: 5, rerank: true }),
        ]);

        const payloads = [
          { results: dense.results, latency: dense.total_ms, fallback: false },
          { results: bm25.results, latency: bm25.latency, fallback: false },
          { results: hybrid.results, latency: hybrid.latency_ms.total, fallback: false },
          { results: rerank.results, latency: rerank.latency_ms.total, fallback: rerank.reranker.fallback },
        ];

        for (let i = 0; i < methods.length; i++) {
          const ranked = [...new Set(payloads[i].results.map(r => r.source).filter(Boolean))];
          const relevant = new Set(q.relevant_sources);
          const hits = ranked.map(source => relevant.has(source) ? 1 : 0);
          const first = hits.indexOf(1);
          const dcg = hits.slice(0, 5).reduce<number>((sum, hit, index) =>
            sum + hit / Math.log2(index + 2), 0);
          const ideal = Array.from({ length: Math.min(5, relevant.size) },
            (_, index) => 1 / Math.log2(index + 2)).reduce((a, b) => a + b, 0);

          records.push({
            type: q.type,
            method: methods[i],
            recall: relevant.size ? hits.slice(0, 5).reduce<number>((a, b) => a + b, 0) / relevant.size : 0,
            mrr: first < 0 ? 0 : 1 / (first + 1),
            ndcg: ideal ? dcg / ideal : 0,
            latency: payloads[i].latency,
            fallback: payloads[i].fallback,
          });
        }
      }

      const summarize = (items: typeof records) => {
        const n = items.length || 1;
        return {
          queries: items.length,
          recall_at_5: Number((items.reduce((a, r) => a + r.recall, 0) / n).toFixed(4)),
          mrr: Number((items.reduce((a, r) => a + r.mrr, 0) / n).toFixed(4)),
          ndcg_at_5: Number((items.reduce((a, r) => a + r.ndcg, 0) / n).toFixed(4)),
          avg_latency_ms: Number((items.reduce((a, r) => a + r.latency, 0) / n).toFixed(2)),
          reranker_fallbacks: items.filter(r => r.fallback).length,
        };
      };

      const overall = Object.fromEntries(methods.map(method =>
        [method, summarize(records.filter(r => r.method === method))]));
      const by_query_type = Object.fromEntries(methods.map(method =>
        [method, Object.fromEntries(['semantic', 'exact', 'mixed'].map(type =>
          [type, summarize(records.filter(r => r.method === method && r.type === type))]))]));

      res.json({
        split,
        total_questions: questions.length,
        overall,
        by_query_type,
        completed_at: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Evaluation failed.',
      });
    }
  });
  return router;
}
