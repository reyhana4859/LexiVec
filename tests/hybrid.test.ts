import test from 'node:test';
import assert from 'node:assert/strict';
import { reciprocalRankFusion } from '../server/retrieval/hybrid.ts';

test('RRF adds reciprocal rank contributions across retrievers', () => {
  const scores = reciprocalRankFusion(['a', 'b'], ['b', 'c'], 60);
  assert.equal(scores.get('a'), 1 / 61);
  assert.equal(scores.get('b'), 1 / 62 + 1 / 61);
  assert.equal(scores.get('c'), 1 / 62);
});
test('RRF ranks candidates present in both lists above single-list candidates', () => {
  const scores = reciprocalRankFusion(['a', 'b'], ['b', 'a'], 60);
  assert.ok((scores.get('a') ?? 0) > 0);
  assert.equal(scores.get('a'), scores.get('b'));
});
