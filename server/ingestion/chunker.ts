import type { DocumentChunk, ExtractedSection, LoadedDocument } from '../models.ts';
import { createLogger } from '../logger.ts';

const log = createLogger('chunker');

export interface ChunkOptions {
  chunkSizeChars: number;
  chunkOverlapChars: number;
  minChunkChars: number;
  preserveHeadings: boolean;
}

export function estimateTokens(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  // Standard heuristic blending word count and char density
  return Math.max(1, Math.round(Math.max(words * 1.33, text.length / 4)));
}

function splitRecursively(text: string, maxSize: number, separators: string[]): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxSize) return [trimmed];

  if (separators.length === 0) {
    // Hard word-boundary fallback (never mid-word unless a single token exceeds maxSize)
    const words = trimmed.split(/\s+/);
    const out: string[] = [];
    let current = '';
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= maxSize) {
        current += ` ${word}`;
      } else {
        out.push(current);
        current = word;
      }
    }
    if (current) out.push(current);
    return out;
  }

  const [sep, ...rest] = separators;
  const rawParts =
    sep === 'sentence'
      ? trimmed.split(/(?<=[.!?])\s+/)
      : trimmed.split(sep);

  if (rawParts.length <= 1) {
    return splitRecursively(trimmed, maxSize, rest);
  }

  const joiner = sep === 'sentence' ? ' ' : sep;
  const pieces: string[] = [];
  let current = '';

  for (const rawPart of rawParts) {
    const part = rawPart.trim();
    if (!part) continue;

    if (part.length > maxSize) {
      if (current) {
        pieces.push(current.trim());
        current = '';
      }
      pieces.push(...splitRecursively(part, maxSize, rest));
      continue;
    }

    const candidate = current ? `${current}${joiner}${part}` : part;
    if (candidate.length <= maxSize) {
      current = candidate;
    } else {
      if (current) pieces.push(current.trim());
      current = part;
    }
  }

  if (current.trim()) {
    pieces.push(current.trim());
  }

  return pieces;
}

function extractOverlapTail(text: string, targetOverlap: number): string {
  if (targetOverlap <= 0 || text.length === 0) return '';
  if (text.length <= targetOverlap) return text;
  const slice = text.slice(text.length - targetOverlap);
  // Align overlap cleanly to the next word boundary
  const firstSpace = slice.indexOf(' ');
  if (firstSpace > 0 && firstSpace < slice.length * 0.4) {
    return slice.slice(firstSpace + 1).trim();
  }
  return slice.trim();
}

function chunkSection(
  section: ExtractedSection,
  opts: ChunkOptions,
): Array<{ text: string; page?: number; section?: string; overlapPrefixChars: number }> {
  const separators = ['\n\n', '\n', 'sentence', ' '];
  const basePieces = splitRecursively(section.text, opts.chunkSizeChars, separators);

  if (basePieces.length === 0) return [];

  const result: Array<{ text: string; page?: number; section?: string; overlapPrefixChars: number }> = [];
  for (let i = 0; i < basePieces.length; i += 1) {
    const piece = basePieces[i];
    if (i === 0) {
      result.push({
        text: piece,
        page: section.page,
        section: section.section,
        overlapPrefixChars: 0,
      });
      continue;
    }

    const overlapTail = extractOverlapTail(basePieces[i - 1], opts.chunkOverlapChars);
    if (overlapTail && !piece.startsWith(overlapTail)) {
      const combined = `${overlapTail}\n${piece}`;
      result.push({
        text: combined,
        page: section.page,
        section: section.section,
        overlapPrefixChars: overlapTail.length,
      });
    } else {
      result.push({
        text: piece,
        page: section.page,
        section: section.section,
        overlapPrefixChars: 0,
      });
    }
  }

  // Merge tiny trailing chunks when safe
  if (result.length > 1) {
    const last = result[result.length - 1];
    if (last.text.length < opts.minChunkChars) {
      const prev = result[result.length - 2];
      if (prev.text.length + last.text.length <= opts.chunkSizeChars * 1.35) {
        prev.text = `${prev.text}\n\n${last.text.slice(last.overlapPrefixChars).trim()}`;
        result.pop();
      }
    }
  }

  return result;
}

export function chunkDocument(
  docId: string,
  loaded: LoadedDocument,
  opts: ChunkOptions,
): DocumentChunk[] {
  const rawChunks: Array<{
    text: string;
    page?: number;
    section?: string;
    overlapPrefixChars: number;
  }> = [];

  for (const section of loaded.sections) {
    const sectionChunks = chunkSection(section, opts);
    rawChunks.push(...sectionChunks);
  }

  // If headings preservation is enabled and chunks from same page are tiny, keep section label attached
  const finalChunks: DocumentChunk[] = rawChunks.map((item, idx) => {
    const needsPrefix =
      opts.preserveHeadings &&
      Boolean(item.section) &&
      !item.text.includes(item.section ?? '') &&
      loaded.extension === '.md';
    const prefix = needsPrefix ? `[${item.section}]\n` : '';
    const chunkText = `${prefix}${item.text}`;

    return {
      id: `${docId}::c${String(idx).padStart(3, '0')}`,
      doc_id: docId,
      chunk_index: idx,
      total_chunks: rawChunks.length,
      text: chunkText,
      source: loaded.filename,
      title: loaded.title,
      page: item.page,
      section: item.section,
      char_count: chunkText.length,
      token_count: estimateTokens(chunkText),
      overlap_prefix_chars: item.overlapPrefixChars > 0 ? item.overlapPrefixChars : 0,
      embedded: false,
      metadata: {
        ...loaded.metadata,
        chunk_strategy: 'recursive_semantic',
        chunk_size_target: opts.chunkSizeChars,
        chunk_overlap_target: opts.chunkOverlapChars,
        ...(item.page !== undefined ? { page: item.page } : {}),
        ...(item.section ? { section: item.section } : {}),
        ...(prefix ? { heading_prefix_chars: prefix.length } : {}),
      },
    };
  });

  log.info('Chunked document', {
    doc_id: docId,
    source: loaded.filename,
    chunks: finalChunks.length,
    chunk_size: opts.chunkSizeChars,
    overlap: opts.chunkOverlapChars,
  });

  return finalChunks;
}
