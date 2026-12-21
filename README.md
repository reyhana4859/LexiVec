<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/1eacb080-71e3-4825-8678-3bbef5bac1ac

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`


## Phase 5 — Grounded generation

Set `GEMINI_API_KEY` on the server. The generation model defaults to
`gemini-2.5-flash`; override it with `GEMINI_GENERATION_MODEL`.

Call `POST /api/generate/grounded` with:

```json
{
  "query": "What does the payment API do after a failed request?",
  "top_k": 5
}
```

The endpoint runs Phase 4 hybrid retrieval, generates a structured answer, then
checks each citation against the retrieved chunks. A citation is retained only
when its chunk ID belongs to the retrieved set, its quote occurs in that chunk,
and a separate model check judges the quote to support the claim. Source and
page are copied from stored chunk metadata, never from model output. If no
claim survives verification, the endpoint returns
`not found in the provided documents`.

The response includes `claims`, flattened verified `citations`, and
`rejected_citations` for auditing. PDF citations include page numbers;
Markdown and TXT citations use `page: null`.
