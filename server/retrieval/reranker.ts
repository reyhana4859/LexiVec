export interface RerankCandidate { chunk_id: string; text: string }
export interface RerankScore { chunk_id: string; score: number }
export interface Reranker {
  rerank(query: string, candidates: RerankCandidate[], model: string): Promise<RerankScore[]>;
}

/**
 * Optional cross-encoder adapter. Configure RERANKER_URL to a service accepting
 * { query, documents, model } and returning { results: [{ index, score }] }.
 * Keeping transport behind this interface allows swapping in a local bge service.
 */
class HttpCrossEncoderReranker implements Reranker {
  async rerank(query: string, candidates: RerankCandidate[], model: string): Promise<RerankScore[]> {
    const endpoint = process.env.RERANKER_URL;
    if (!endpoint) throw new Error('RERANKER_URL is not configured');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (process.env.RERANKER_API_KEY) headers.Authorization = `Bearer ${process.env.RERANKER_API_KEY}`;
    const response = await fetch(endpoint, {
      method: 'POST', headers,
      body: JSON.stringify({ query, documents: candidates.map((c) => c.text), model }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`Reranker returned HTTP ${response.status}`);
    const payload = await response.json() as { results?: Array<{ index: number; score: number }> };
    if (!Array.isArray(payload.results)) throw new Error('Invalid reranker response: expected results array');
    return payload.results.filter((r) => Number.isInteger(r.index) && r.index >= 0 && r.index < candidates.length && Number.isFinite(r.score))
      .map((r) => ({ chunk_id: candidates[r.index].chunk_id, score: r.score }));
  }
}
const reranker: Reranker = new HttpCrossEncoderReranker();
export function rerankCandidates(query: string, candidates: RerankCandidate[], model: string): Promise<RerankScore[]> {
  return reranker.rerank(query, candidates, model);
}
