import fs from 'node:fs';

type Question = { id: string; type: 'semantic' | 'exact' | 'mixed'; split: 'dev' | 'test'; question: string; relevant_sources: string[] };
type Result = { source?: string; score_dense?: number; score_bm25?: number; score_fusion?: number; score_rerank?: number };
type Payload = { results?: Result[]; latency_ms?: { total?: number }; reranker?: { used?: boolean; fallback?: boolean } };
const base = process.env.EVAL_API_URL ?? 'http://localhost:3000/api';
const dataset = JSON.parse(fs.readFileSync(new URL('./questions.json', import.meta.url), 'utf8')) as { questions: Question[] };
const split = (process.argv[2] ?? 'test') as 'dev' | 'test' | 'all';
const questions = dataset.questions.filter((q) => split === 'all' || q.split === split);
if (!questions.length) throw new Error(`No questions for split ${split}`);

async function post(path: string, body: unknown): Promise<Payload> {
  const response = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${path} failed: HTTP ${response.status} ${await response.text()}`);
  return await response.json() as Payload;
}
function metrics(results: Result[], relevant: string[]) {
  const rel = new Set(relevant);
  // Evaluate source-document relevance once per document, not once per chunk.
  // Multiple retrieved chunks from the same file must not inflate Recall@5 or nDCG@5.
  const ranked = [...new Set(results.map((r) => r.source ?? '').filter(Boolean))];
  const hits = ranked.map((source) => rel.has(source) ? 1 : 0);
  const first = hits.indexOf(1);
  const dcg = hits.slice(0, 5).reduce<number>((sum, hit, i) => sum + hit / Math.log2(i + 2), 0);
  const ideal = Array.from({ length: Math.min(5, relevant.length) }, (_, i) => 1 / Math.log2(i + 2)).reduce<number>((a, b) => a + b, 0);
  return { recall5: hits.slice(0, 5).reduce<number>((a, b) => a + b, 0) / rel.size, mrr: first < 0 ? 0 : 1 / (first + 1), ndcg5: ideal ? dcg / ideal : 0 };
}
const methods = ['dense', 'bm25', 'hybrid', 'hybrid_rerank'] as const;
const records: Array<{ type: string; method: string; scores: ReturnType<typeof metrics>; latency: number; fallback: boolean }> = [];
for (const q of questions) {
  const [dense, bm25, hybrid, rerank] = await Promise.all([
    post('/search/dense', { query: q.question, top_k: 25, min_similarity: 0 }),
    post('/retrieval/keyword', { query: q.question, top_k: 25 }),
    post('/retrieval/hybrid', { query: q.question, candidate_count: 30, top_k: 5, rerank: false }),
    post('/retrieval/hybrid', { query: q.question, candidate_count: 30, top_k: 5, rerank: true }),
  ]);
  const payloads = [dense, bm25, hybrid, rerank];
  for (let i = 0; i < methods.length; i++) {
    const p = payloads[i];
    records.push({ type: q.type, method: methods[i], scores: metrics(p.results ?? [], q.relevant_sources), latency: p.latency_ms?.total ?? (p as Payload & { total_ms?: number; search_ms?: number }).total_ms ?? (p as Payload & { search_ms?: number }).search_ms ?? 0, fallback: p.reranker?.fallback ?? false });
  }
}
function summarize(items: typeof records) {
  const n = items.length || 1;
  return { queries: items.length, recall_at_5: Number(items.reduce((s, r) => s + r.scores.recall5, 0) / n).toFixed(4), mrr: Number(items.reduce((s, r) => s + r.scores.mrr, 0) / n).toFixed(4), ndcg_at_5: Number(items.reduce((s, r) => s + r.scores.ndcg5, 0) / n).toFixed(4), avg_latency_ms: Number(items.reduce((s, r) => s + r.latency, 0) / n).toFixed(2), reranker_fallbacks: items.filter((r) => r.fallback).length };
}
const report: Record<string, unknown> = { split, total_questions: questions.length, overall: {}, by_query_type: {} };
for (const method of methods) {
  (report.overall as Record<string, unknown>)[method] = summarize(records.filter((r) => r.method === method));
  (report.by_query_type as Record<string, unknown>)[method] = Object.fromEntries(['semantic','exact','mixed'].map((type) => [type, summarize(records.filter((r) => r.method === method && r.type === type))]));
}
console.log(JSON.stringify(report, null, 2));
