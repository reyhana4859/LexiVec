import type { HybridResult } from '../retrieval/hybrid.ts';
import type { ContextSourceItem } from './prompt.ts';

export type AnswerConfidence = 'high' | 'medium' | 'low' | 'insufficient_context';

export interface ClaimedCitation {
  source_label?: string;
  chunk_id?: string;
  quote?: string;
}

export interface VerifiedCitation {
  id: string;
  label: string; // e.g., "S1"
  index: number; // 1-based number matching [1] or [S1]
  chunk_id: string;
  doc_id: string;
  source: string;
  title: string;
  page?: number;
  section?: string;
  quote: string;
  matched_text: string;
  start_offset: number | null;
  end_offset: number | null;
  match_type: 'exact' | 'normalized' | 'token_overlap';
  match_score: number;
  verified: true;
  score_dense: number | null;
  score_bm25: number | null;
  score_fusion: number;
  score_rerank: number | null;
}

export interface RejectedCitation {
  source_label?: string;
  chunk_id?: string;
  quote: string;
  reason: 'unknown_source' | 'empty_quote' | 'quote_not_found';
}

export interface CitationVerificationResult {
  verified: VerifiedCitation[];
  rejected: RejectedCitation[];
  sources_used: Array<{
    label: string;
    chunk_id: string;
    doc_id: string;
    source: string;
    title: string;
    page?: number;
    section?: string;
  }>;
  inline_labels_found: string[];
  inline_labels_invalid: string[];
  citation_accuracy: number; // 0..1
}

function normalizeForMatch(raw: string): { normalized: string; indexMap: number[] } {
  let normalized = '';
  const indexMap: number[] = [];
  let pendingSpace = false;
  let spaceStart = 0;

  for (let i = 0; i < raw.length; i += 1) {
    const rawChar = raw[i];
    const mapped = rawChar
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, '-')
      .toLowerCase();

    if (/\s/.test(mapped)) {
      if (normalized.length > 0 && !pendingSpace) {
        pendingSpace = true;
        spaceStart = i;
      }
      continue;
    }

    if (pendingSpace) {
      normalized += ' ';
      indexMap.push(spaceStart);
      pendingSpace = false;
    }

    for (let j = 0; j < mapped.length; j += 1) {
      normalized += mapped[j];
      indexMap.push(i);
    }
  }

  return { normalized, indexMap };
}

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

/**
 * Verifies a claimed quote against a single chunk's verbatim text.
 * Never invents matches: only accepts exact substring, whitespace/case-normalized substring,
 * or very high contiguous sentence/token overlap (>= 0.80) where we still return the real chunk text.
 */
export function verifyQuoteInChunk(
  quoteRaw: string,
  chunkText: string,
): {
  verified: boolean;
  matchType?: 'exact' | 'normalized' | 'token_overlap';
  matchScore: number;
  matchedText?: string;
  startOffset: number | null;
  endOffset: number | null;
} {
  const quote = quoteRaw.trim().replace(/^["'“”]+|["'“”]+$/g, '').trim();
  if (quote.length < 4) {
    return { verified: false, matchScore: 0, startOffset: null, endOffset: null };
  }

  // 1. Exact substring match
  const exactIdx = chunkText.indexOf(quote);
  if (exactIdx !== -1) {
    return {
      verified: true,
      matchType: 'exact',
      matchScore: 1,
      matchedText: chunkText.slice(exactIdx, exactIdx + quote.length),
      startOffset: exactIdx,
      endOffset: exactIdx + quote.length,
    };
  }

  // 2. Normalized whitespace / smart-quote / case-insensitive match
  const normChunk = normalizeForMatch(chunkText);
  const normQuote = normalizeForMatch(quote).normalized;
  if (normQuote.length >= 4) {
    const normIdx = normChunk.normalized.indexOf(normQuote);
    if (normIdx !== -1) {
      const start = normChunk.indexMap[normIdx] ?? 0;
      const lastMapIdx = normIdx + normQuote.length - 1;
      const end = Math.min(chunkText.length, (normChunk.indexMap[lastMapIdx] ?? start) + 1);
      return {
        verified: true,
        matchType: 'normalized',
        matchScore: 0.96,
        matchedText: chunkText.slice(start, end),
        startOffset: start,
        endOffset: end,
      };
    }
  }

  // 3. Conservative token overlap check across chunk sentences/windows (requires >= 0.80 overlap)
  const quoteTokens = tokenizeWords(quote);
  if (quoteTokens.length >= 4) {
    const quoteSet = new Set(quoteTokens);
    const lines = chunkText
      .split(/\n+/)
      .flatMap((line) => line.split(/(?<=[.!?])\s+/))
      .map((s) => s.trim())
      .filter((s) => s.length >= 12);

    let bestScore = 0;
    let bestSegment = '';
    for (const seg of lines) {
      const segSet = new Set(tokenizeWords(seg));
      if (segSet.size === 0) continue;
      let shared = 0;
      for (const tok of quoteSet) {
        if (segSet.has(tok)) shared += 1;
      }
      const ratio = shared / quoteSet.size;
      if (ratio > bestScore) {
        bestScore = ratio;
        bestSegment = seg;
      }
    }

    if (bestScore >= 0.8 && bestSegment) {
      const segStart = chunkText.indexOf(bestSegment);
      return {
        verified: true,
        matchType: 'token_overlap',
        matchScore: Number(bestScore.toFixed(3)),
        matchedText: bestSegment,
        startOffset: segStart >= 0 ? segStart : null,
        endOffset: segStart >= 0 ? segStart + bestSegment.length : null,
      };
    }
    return { verified: false, matchScore: Number(bestScore.toFixed(3)), startOffset: null, endOffset: null };
  }

  return { verified: false, matchScore: 0, startOffset: null, endOffset: null };
}

export function extractInlineSourceLabels(answerText: string): string[] {
  const found = new Set<string>();
  const regex = /\[S(\d+)\]/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(answerText)) !== null) {
    found.add(`S${match[1]}`);
  }
  return Array.from(found);
}

export function verifyCitations(
  answerText: string,
  claimedCitations: ClaimedCitation[],
  contextSources: ContextSourceItem[],
): CitationVerificationResult {
  const byLabel = new Map<string, ContextSourceItem>();
  const byChunkId = new Map<string, ContextSourceItem>();

  for (const item of contextSources) {
    byLabel.set(item.label.toUpperCase(), item);
    byChunkId.set(item.chunk.chunk_id, item);
  }

  const inlineLabelsFound = extractInlineSourceLabels(answerText);
  const inlineLabelsInvalid = inlineLabelsFound.filter((lbl) => !byLabel.has(lbl.toUpperCase()));

  const verified: VerifiedCitation[] = [];
  const rejected: RejectedCitation[] = [];
  const dedupeKey = new Set<string>();

  for (const claimed of claimedCitations) {
    const labelKey = claimed.source_label?.trim().toUpperCase().replace(/^\[|\]$/g, '');
    const chunkKey = claimed.chunk_id?.trim();
    const quote = (claimed.quote ?? '').trim();

    if (!quote) {
      rejected.push({
        source_label: claimed.source_label,
        chunk_id: claimed.chunk_id,
        quote: '',
        reason: 'empty_quote',
      });
      continue;
    }

    // Look up by chunk_id first, then by source_label, enforcing consistency if both provided
    const target =
      (chunkKey ? byChunkId.get(chunkKey) : undefined) ??
      (labelKey ? byLabel.get(labelKey) : undefined);

    if (!target) {
      rejected.push({
        source_label: claimed.source_label,
        chunk_id: claimed.chunk_id,
        quote,
        reason: 'unknown_source',
      });
      continue;
    }

    const check = verifyQuoteInChunk(quote, target.chunk.text);
    if (!check.verified || !check.matchedText) {
      rejected.push({
        source_label: target.label,
        chunk_id: target.chunk.chunk_id,
        quote,
        reason: 'quote_not_found',
      });
      continue;
    }

    const key = `${target.chunk.chunk_id}::${check.matchedText.toLowerCase().slice(0, 80)}`;
    if (dedupeKey.has(key)) continue;
    dedupeKey.add(key);

    verified.push({
      id: `${target.chunk.chunk_id}-c${verified.length + 1}`,
      label: target.label,
      index: target.index,
      chunk_id: target.chunk.chunk_id,
      doc_id: target.chunk.doc_id,
      source: target.chunk.source,
      title: target.chunk.title,
      page: target.chunk.page,
      section: target.chunk.section,
      quote,
      matched_text: check.matchedText,
      start_offset: check.startOffset,
      end_offset: check.endOffset,
      match_type: check.matchType ?? 'exact',
      match_score: check.matchScore,
      verified: true,
      score_dense: target.chunk.score_dense,
      score_bm25: target.chunk.score_bm25,
      score_fusion: target.chunk.score_fusion,
      score_rerank: target.chunk.score_rerank,
    });
  }

  const totalClaimed = verified.length + rejected.length;
  const citationAccuracy =
    totalClaimed > 0
      ? Number((verified.length / totalClaimed).toFixed(3))
      : inlineLabelsFound.length > 0 && inlineLabelsInvalid.length === 0
        ? 1
        : 0;

  const usedSourceMap = new Map<string, HybridResult & { label: string }>();
  for (const v of verified) {
    const src = byChunkId.get(v.chunk_id);
    if (src && !usedSourceMap.has(v.chunk_id)) {
      usedSourceMap.set(v.chunk_id, { ...src.chunk, label: src.label });
    }
  }

  const sources_used = Array.from(usedSourceMap.values()).map((c) => ({
    label: c.label,
    chunk_id: c.chunk_id,
    doc_id: c.doc_id,
    source: c.source,
    title: c.title,
    page: c.page,
    section: c.section,
  }));

  return {
    verified,
    rejected,
    sources_used,
    inline_labels_found: inlineLabelsFound,
    inline_labels_invalid: inlineLabelsInvalid,
    citation_accuracy: citationAccuracy,
  };
}

export function deriveConfidence(params: {
  modelGrounded: boolean;
  modelConfidence?: string;
  verifiedCount: number;
  rejectedCount: number;
  topDenseScore: number | null;
}): AnswerConfidence {
  if (!params.modelGrounded || params.modelConfidence === 'insufficient_context') {
    return 'insufficient_context';
  }
  if (params.verifiedCount === 0) {
    return 'low';
  }
  if (
    params.rejectedCount === 0 &&
    params.verifiedCount >= 1 &&
    params.modelConfidence === 'high' &&
    (params.topDenseScore === null || params.topDenseScore >= 0.45)
  ) {
    return 'high';
  }
  if (params.rejectedCount > params.verifiedCount) {
    return 'low';
  }
  return params.modelConfidence === 'low' ? 'low' : 'medium';
}
