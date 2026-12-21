import type { HybridResult } from '../retrieval/hybrid.ts';

export interface ContextSourceItem {
  label: string; // e.g., "S1", "S2"
  index: number; // 1-based
  chunk: HybridResult;
}

export const STRICT_RAG_SYSTEM_INSTRUCTION = `You are a precision-grounded question-answering engine for internal company documentation.

STRICT GROUNDING RULES:
1. Answer ONLY using facts explicitly stated in the provided Context Sources ([S1], [S2], ...). Do NOT use outside knowledge, assumptions, or extrapolation.
2. If the provided context does not contain enough information to answer the question accurately, set "grounded": false, "confidence": "insufficient_context", leave "citations" as [], and clearly state what is missing or that the indexed documents do not answer the question.
3. For every factual claim in "answer_text", reference the supporting source label inline using bracket notation such as [S1] or [S2].
4. Every entry in "citations" MUST include:
   - "source_label": exact label like "S1"
   - "chunk_id": exact chunk_id from that source block
   - "quote": a VERBATIM substring copied character-for-character from that source's text (10–280 characters). Do NOT paraphrase, alter punctuation, or invent ellipses inside "quote".
5. Keep "answer_text" concise, well-structured, and direct (2–6 sentences or brief bullet points when listing steps).
6. Never fabricate error codes, SLAs, policy numbers, file names, or quotes.`;

export function buildContextSources(results: HybridResult[]): ContextSourceItem[] {
  return results.map((chunk, idx) => ({
    label: `S${idx + 1}`,
    index: idx + 1,
    chunk,
  }));
}

export function formatGroundedUserPrompt(query: string, sources: ContextSourceItem[]): string {
  const formattedSources = sources
    .map(({ label, chunk }) => {
      const locationParts = [`source=${chunk.source}`];
      if (chunk.page !== undefined) locationParts.push(`page=${chunk.page}`);
      if (chunk.section) locationParts.push(`section="${chunk.section}"`);
      return [
        `[${label}] chunk_id=${chunk.chunk_id} | ${locationParts.join(' | ')}`,
        `title: ${chunk.title}`,
        `text:`,
        chunk.text.trim(),
      ].join('\n');
    })
    .join('\n\n---\n\n');

  return [
    `QUESTION:`,
    query.trim(),
    ``,
    `CONTEXT SOURCES (${sources.length}):`,
    formattedSources,
    ``,
    `Return JSON matching the requested schema with grounded answers and exact verbatim quotes copied directly from the source text above.`,
  ].join('\n');
}
