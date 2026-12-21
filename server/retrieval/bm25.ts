import fs from 'node:fs';
import path from 'node:path';
import { getDataStoreDir } from '../config.ts';
import type { DocumentChunk } from '../models.ts';

type Entry = { chunk_id: string; doc_id: string; tokens: string[]; length: number };
type PersistedIndex = { version: 1; entries: Entry[]; avg_length: number };

const K1 = 1.5;
const B = 0.75;

// Keep technical identifiers intact while also indexing their useful components.
export function tokenize(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z0-9]+(?:[._:/_-][a-z0-9]+)*/g) ?? [];
  const tokens: string[] = [];
  for (const term of matches) {
    tokens.push(term);
    if (/[-._:/]/.test(term)) {
      tokens.push(...term.split(/[-._:/]+/).filter(Boolean));
    }
  }
  return tokens;
}

export class BM25Index {
  private entries: Entry[] = [];
  private avgLength = 0;
  private readonly filePath = path.join(getDataStoreDir(), 'bm25_index.json');

  constructor(chunks: DocumentChunk[] = []) {
    this.load();
    if (chunks.length) this.rebuild(chunks);
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as PersistedIndex;
      if (parsed.version === 1 && Array.isArray(parsed.entries)) {
        this.entries = parsed.entries;
        this.avgLength = parsed.avg_length || 0;
      }
    } catch {
      this.entries = [];
      this.avgLength = 0;
    }
  }

  private persist(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries: this.entries, avg_length: this.avgLength }), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  rebuild(chunks: DocumentChunk[]): void {
    this.entries = chunks.map((chunk) => {
      const tokens = tokenize([chunk.title, chunk.source, chunk.section ?? '', chunk.text].join(' '));
      return { chunk_id: chunk.id, doc_id: chunk.doc_id, tokens, length: tokens.length };
    });
    this.avgLength = this.entries.length
      ? this.entries.reduce((sum, entry) => sum + entry.length, 0) / this.entries.length
      : 0;
    this.persist();
  }

  search(query: string, options: { topK?: number; docId?: string } = {}): Array<{ chunk_id: string; doc_id: string; score: number }> {
    const terms = [...new Set(tokenize(query))];
    if (!terms.length || !this.entries.length) return [];
    const candidates = options.docId ? this.entries.filter((entry) => entry.doc_id === options.docId) : this.entries;
    const n = candidates.length;
    if (!n) return [];
    const documentFrequency = new Map<string, number>();
    for (const term of terms) {
      documentFrequency.set(term, candidates.reduce((count, entry) => count + (entry.tokens.includes(term) ? 1 : 0), 0));
    }
    const results = candidates.map((entry) => {
      const frequencies = new Map<string, number>();
      for (const token of entry.tokens) frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
      let score = 0;
      for (const term of terms) {
        const tf = frequencies.get(term) ?? 0;
        if (!tf) continue;
        const df = documentFrequency.get(term) ?? 0;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        const denominator = tf + K1 * (1 - B + B * entry.length / (this.avgLength || 1));
        score += idf * (tf * (K1 + 1)) / denominator;
      }
      return { chunk_id: entry.chunk_id, doc_id: entry.doc_id, score };
    });
    return results.filter((item) => item.score > 0).sort((a, b) => b.score - a.score)
      .slice(0, Math.max(1, Math.min(100, Math.round(options.topK ?? 6))));
  }
}

export const bm25Index = new BM25Index();
