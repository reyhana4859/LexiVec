import fs from 'node:fs';
import path from 'node:path';
import { getDataStoreDir } from '../config.ts';
import { createLogger } from '../logger.ts';
import type { VectorRecord } from '../models.ts';

const log = createLogger('vector_store');

function getVectorsFile(): string {
  return path.join(getDataStoreDir(), 'vectors.json');
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function cosineSimilarity(
  a: number[],
  aNorm: number,
  b: number[],
  bNorm: number,
): number {
  if (a.length !== b.length || aNorm === 0 || bNorm === 0) {
    return 0;
  }
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
  }
  return dot / (aNorm * bNorm);
}

class LocalVectorStore {
  private records = new Map<string, VectorRecord>();
  private loaded = false;

  private ensureLoaded(): void {
    if (this.loaded) return;
    const file = getVectorsFile();
    try {
      if (fs.existsSync(file)) {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as VectorRecord[];
        if (Array.isArray(parsed)) {
          for (const rec of parsed) {
            if (rec && rec.chunk_id && Array.isArray(rec.values)) {
              this.records.set(rec.chunk_id, rec);
            }
          }
        }
      }
    } catch (err) {
      log.warn('Failed to read vectors.json; initializing empty vector index', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    this.loaded = true;
    log.info('Loaded vector store', { vectors: this.records.size });
  }

  private persist(): void {
    const file = getVectorsFile();
    writeJsonAtomic(file, Array.from(this.records.values()));
  }

  upsert(records: VectorRecord[]): void {
    this.ensureLoaded();
    for (const rec of records) {
      this.records.set(rec.chunk_id, rec);
    }
    this.persist();
    log.info('Upserted vectors', {
      added_or_updated: records.length,
      total_vectors: this.records.size,
    });
  }

  deleteByDocId(docId: string): number {
    this.ensureLoaded();
    let removed = 0;
    for (const [chunkId, rec] of this.records.entries()) {
      if (rec.doc_id === docId) {
        this.records.delete(chunkId);
        removed += 1;
      }
    }
    if (removed > 0) {
      this.persist();
    }
    return removed;
  }

  getByChunkId(chunkId: string): VectorRecord | undefined {
    this.ensureLoaded();
    return this.records.get(chunkId);
  }

  search(
    queryVector: number[],
    queryNorm: number,
    options: { topK: number; minSimilarity: number; docId?: string },
  ): Array<{ chunk_id: string; score: number }> {
    this.ensureLoaded();
    const scored: Array<{ chunk_id: string; score: number }> = [];

    for (const rec of this.records.values()) {
      if (options.docId && rec.doc_id !== options.docId) continue;
      if (rec.dim !== queryVector.length) continue;
      const score = cosineSimilarity(queryVector, queryNorm, rec.values, rec.norm);
      if (score >= options.minSimilarity) {
        scored.push({ chunk_id: rec.chunk_id, score });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, options.topK);
  }

  getStats(): {
    vector_count: number;
    dimensions: number | null;
    models: string[];
    storage_bytes: number;
  } {
    this.ensureLoaded();
    const file = getVectorsFile();
    let storageBytes = 0;
    try {
      if (fs.existsSync(file)) {
        storageBytes = fs.statSync(file).size;
      }
    } catch {
      storageBytes = 0;
    }

    const models = new Set<string>();
    let dim: number | null = null;
    for (const rec of this.records.values()) {
      models.add(rec.model);
      if (dim === null) dim = rec.dim;
    }

    return {
      vector_count: this.records.size,
      dimensions: dim,
      models: Array.from(models),
      storage_bytes: storageBytes,
    };
  }
}

export const vectorStore = new LocalVectorStore();
