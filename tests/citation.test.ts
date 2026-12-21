import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deriveConfidence,
  extractInlineSourceLabels,
  verifyCitations,
  verifyQuoteInChunk,
} from '../server/generation/citation.ts';
import type { ContextSourceItem } from '../server/generation/prompt.ts';

const SAMPLE_SOURCES: ContextSourceItem[] = [
  {
    label: 'S1',
    index: 1,
    chunk: {
      rank: 1,
      chunk_id: 'api-errors-md-c0',
      doc_id: 'api-errors-md',
      title: 'Merchant API Error Reference',
      source: 'api_error_reference.md',
      page: 1,
      section: 'ERR-5034',
      text: 'ERR-5034 indicates a temporary upstream processor timeout. Clients must retry with exponential backoff starting at 2 seconds and must NOT decline the customer card.',
      chunk_index: 0,
      token_count: 28,
      char_count: 170,
      metadata: {},
      score_dense: 0.78,
      score_bm25: 5.2,
      score_fusion: 0.032,
      score_rerank: null,
    },
  },
  {
    label: 'S2',
    index: 2,
    chunk: {
      rank: 2,
      chunk_id: 'incident-txt-c1',
      doc_id: 'incident-txt',
      title: 'Incident Response Policy',
      source: 'incident_response_policy.txt',
      page: 2,
      section: 'SLA',
      text: 'SEV-1 incidents require on-call acknowledgement within 5 minutes and regulatory breach notifications within 72 hours of confirmation.',
      chunk_index: 1,
      token_count: 21,
      char_count: 132,
      metadata: {},
      score_dense: 0.64,
      score_bm25: 3.1,
      score_fusion: 0.029,
      score_rerank: null,
    },
  },
];

test('verifyQuoteInChunk matches exact verbatim quote with character offsets', () => {
  const quote = 'exponential backoff starting at 2 seconds';
  const result = verifyQuoteInChunk(quote, SAMPLE_SOURCES[0].chunk.text);
  assert.equal(result.verified, true);
  assert.equal(result.matchType, 'exact');
  assert.equal(result.matchScore, 1);
  assert.equal(
    SAMPLE_SOURCES[0].chunk.text.slice(result.startOffset!, result.endOffset!),
    quote,
  );
});

test('verifyQuoteInChunk matches normalized whitespace and rejects fabricated quotes', () => {
  const normResult = verifyQuoteInChunk(
    'on-call   acknowledgement\nwithin 5 minutes',
    SAMPLE_SOURCES[1].chunk.text,
  );
  assert.equal(normResult.verified, true);
  assert.equal(normResult.matchType, 'normalized');

  const fakeResult = verifyQuoteInChunk(
    'SEV-1 requires a 30-day investigation before alerting anyone.',
    SAMPLE_SOURCES[1].chunk.text,
  );
  assert.equal(fakeResult.verified, false);
});

test('verifyCitations separates verified and rejected citations and flags invalid inline labels', () => {
  const answer =
    'For ERR-5034, retry with exponential backoff [S1]. Acknowledge SEV-1 in 5 minutes [S2]. See also [S9].';
  const outcome = verifyCitations(
    answer,
    [
      {
        source_label: 'S1',
        chunk_id: 'api-errors-md-c0',
        quote: 'Clients must retry with exponential backoff starting at 2 seconds',
      },
      {
        source_label: 'S2',
        chunk_id: 'incident-txt-c1',
        quote: 'Completely fabricated sentence not present anywhere in policy.',
      },
      {
        source_label: 'S9',
        chunk_id: 'ghost-chunk',
        quote: 'Some quote from an unknown source',
      },
    ],
    SAMPLE_SOURCES,
  );

  assert.equal(outcome.verified.length, 1);
  assert.equal(outcome.verified[0].chunk_id, 'api-errors-md-c0');
  assert.equal(outcome.rejected.length, 2);
  assert.deepEqual(
    outcome.rejected.map((r) => r.reason),
    ['quote_not_found', 'unknown_source'],
  );
  assert.deepEqual(extractInlineSourceLabels(answer), ['S1', 'S2', 'S9']);
  assert.deepEqual(outcome.inline_labels_invalid, ['S9']);
  assert.equal(outcome.citation_accuracy, 0.333);
});

test('deriveConfidence handles insufficient context, high confidence, and unverified answers', () => {
  assert.equal(
    deriveConfidence({
      modelGrounded: false,
      modelConfidence: 'high',
      verifiedCount: 2,
      rejectedCount: 0,
      topDenseScore: 0.9,
    }),
    'insufficient_context',
  );
  assert.equal(
    deriveConfidence({
      modelGrounded: true,
      modelConfidence: 'high',
      verifiedCount: 2,
      rejectedCount: 0,
      topDenseScore: 0.78,
    }),
    'high',
  );
  assert.equal(
    deriveConfidence({
      modelGrounded: true,
      modelConfidence: 'high',
      verifiedCount: 0,
      rejectedCount: 1,
      topDenseScore: 0.8,
    }),
    'low',
  );
});
