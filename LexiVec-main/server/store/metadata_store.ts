import fs from 'node:fs';
import path from 'node:path';
import { getDataStoreDir } from '../config.ts';
import { createLogger } from '../logger.ts';
import type { DocumentChunk, RagDocument } from '../models.ts';

const log = createLogger('metadata_store');

function getFiles() {
  const dir = getDataStoreDir();
  return {
    docsFile: path.join(dir, 'documents.json'),
    chunksFile: path.join(dir, 'chunks.json'),
  };
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (err) {
    log.warn('Failed to parse store file; starting fresh', {
      file: path.basename(filePath),
      error: err instanceof Error ? err.message : String(err),
    });
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

class MetadataStore {
  private docs: RagDocument[] = [];
  private chunks: DocumentChunk[] = [];
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    const { docsFile, chunksFile } = getFiles();
    this.docs = readJsonFile<RagDocument[]>(docsFile, []);
    this.chunks = readJsonFile<DocumentChunk[]>(chunksFile, []);
    this.loaded = true;
    log.info('Loaded metadata store', {
      documents: this.docs.length,
      chunks: this.chunks.length,
    });
  }

  private persist(): void {
    const { docsFile, chunksFile } = getFiles();
    writeJsonAtomic(docsFile, this.docs);
    writeJsonAtomic(chunksFile, this.chunks);
  }

  listDocuments(): RagDocument[] {
    this.ensureLoaded();
    return [...this.docs].sort(
      (a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime(),
    );
  }

  getDocument(docId: string): RagDocument | undefined {
    this.ensureLoaded();
    return this.docs.find((d) => d.id === docId);
  }

  hasDocumentByFilename(filename: string): boolean {
    this.ensureLoaded();
    const target = filename.toLowerCase();
    return this.docs.some((d) => d.filename.toLowerCase() === target);
  }

  listChunks(opts?: { docId?: string; search?: string; embeddedOnly?: boolean }): DocumentChunk[] {
    this.ensureLoaded();
    let result = this.chunks;
    if (opts?.docId) {
      result = result.filter((c) => c.doc_id === opts.docId);
    }
    if (opts?.embeddedOnly) {
      result = result.filter((c) => c.embedded);
    }
    if (opts?.search?.trim()) {
      const q = opts.search.trim().toLowerCase();
      result = result.filter(
        (c) =>
          c.text.toLowerCase().includes(q) ||
          c.source.toLowerCase().includes(q) ||
          (c.section?.toLowerCase().includes(q) ?? false),
      );
    }
    return [...result];
  }

  getChunk(chunkId: string): DocumentChunk | undefined {
    this.ensureLoaded();
    return this.chunks.find((c) => c.id === chunkId);
  }

  upsertDocumentWithChunks(doc: RagDocument, docChunks: DocumentChunk[]): void {
    this.ensureLoaded();
    this.docs = this.docs.filter((d) => d.id !== doc.id);
    this.docs.push(doc);
    this.chunks = this.chunks.filter((c) => c.doc_id !== doc.id);
    this.chunks.push(...docChunks);
    this.persist();
  }

  markChunksEmbedded(
    updates: Array<{ chunk_id: string; model: string; dim: number }>,
  ): void {
    this.ensureLoaded();
    const updateMap = new Map(updates.map((u) => [u.chunk_id, u]));
    const touchedDocIds = new Set<string>();

    for (const chunk of this.chunks) {
      const hit = updateMap.get(chunk.id);
      if (hit) {
        chunk.embedded = true;
        chunk.embedding_model = hit.model;
        chunk.embedding_dim = hit.dim;
        touchedDocIds.add(chunk.doc_id);
      }
    }

    const now = new Date().toISOString();
    for (const doc of this.docs) {
      if (touchedDocIds.has(doc.id)) {
        const docChunks = this.chunks.filter((c) => c.doc_id === doc.id);
        doc.chunk_count = docChunks.length;
        doc.embedded_count = docChunks.filter((c) => c.embedded).length;
        doc.indexed_at = now;
      }
    }

    this.persist();
  }

  deleteDocument(docId: string): { deletedDoc?: RagDocument; deletedChunks: number } {
    this.ensureLoaded();
    const deletedDoc = this.docs.find((d) => d.id === docId);
    if (!deletedDoc) {
      return { deletedChunks: 0 };
    }
    this.docs = this.docs.filter((d) => d.id !== docId);
    const before = this.chunks.length;
    this.chunks = this.chunks.filter((c) => c.doc_id !== docId);
    const deletedChunks = before - this.chunks.length;
    this.persist();
    return { deletedDoc, deletedChunks };
  }

  getStats(): {
    document_count: number;
    chunk_count: number;
    embedded_chunk_count: number;
    pending_chunk_count: number;
    total_tokens: number;
  } {
    this.ensureLoaded();
    const embeddedCount = this.chunks.filter((c) => c.embedded).length;
    const totalTokens = this.chunks.reduce((acc, c) => acc + c.token_count, 0);
    return {
      document_count: this.docs.length,
      chunk_count: this.chunks.length,
      embedded_chunk_count: embeddedCount,
      pending_chunk_count: this.chunks.length - embeddedCount,
      total_tokens: totalTokens,
    };
  }
}

export const metadataStore = new MetadataStore();
