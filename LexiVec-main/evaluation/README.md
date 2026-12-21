# Phase 4 retrieval evaluation

Run after starting the app and ingesting the five bundled sample documents:

```powershell
npm.cmd run eval -- test
npm.cmd run eval -- dev
npm.cmd run eval -- all
```

The 36-question labeled set is split evenly into development and held-out test questions. Relevance is labeled at the source-document level. Metrics include Recall@5, MRR, nDCG@5 and mean latency overall and by semantic, exact-term and mixed query type.

For cross-encoder reranking, set `RERANKER_URL` to a service that accepts:

```json
{ "query": "question", "documents": ["candidate text"], "model": "BAAI/bge-reranker-base" }
```

and returns:

```json
{ "results": [{ "index": 0, "score": 0.92 }] }
```

Optionally set `RERANKER_API_KEY`. The app keeps the reranker disabled by default; enable it in the Hybrid Search view after configuring the service. If the service is unavailable or returns an invalid response, the search logs a warning and returns the RRF order.
