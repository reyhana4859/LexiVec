import test from 'node:test';
import assert from 'node:assert/strict';
import { BM25Index, tokenize } from '../server/retrieval/bm25.ts';
import type { DocumentChunk } from '../server/models.ts';

function chunk(id: string, text: string): DocumentChunk {
  return {
    id, doc_id: 'doc-1', chunk_index: 0, total_chunks: 1, text,
    source: 'test.md', title: 'Test document', char_count: text.length,
    token_count: text.split(/\s+/).length, overlap_prefix_chars: 0,
    embedded: false, metadata: {},
  };
}

test('tokenizer preserves technical identifiers and indexes components', () => {
  const tokens = tokenize('ERR_404 SKU-1234 v2.1.0');
  assert.ok(tokens.includes('err_404'));
  assert.ok(tokens.includes('sku-1234'));
  assert.ok(tokens.includes('sku'));
  assert.ok(tokens.includes('1234'));
  assert.ok(tokens.includes('v2.1.0'));
});

test('BM25 ranks exact technical term matches above unrelated chunks', () => {
  const index = new BM25Index();
  index.rebuild([
    chunk('a', 'The service returned ERR_404 while loading.'),
    chunk('b', 'A general database maintenance procedure.'),
    chunk('c', 'SKU-1234 inventory record.'),
  ]);
  const results = index.search('ERR_404', { topK: 5 });
  assert.equal(results[0]?.chunk_id, 'a');
  assert.ok(results[0].score > 0);
  assert.equal(results.length, 1);
});

test('BM25 supports component matching and empty queries', () => {
  const index = new BM25Index();
  index.rebuild([chunk('a', 'Product SKU-1234 was not found.')]);
  assert.equal(index.search('1234').length, 1);
  assert.deepEqual(index.search('   '), []);
});

test('BM25 respects document filters and topK', () => {
  const index = new BM25Index();
  index.rebuild([
    chunk('a', 'timeout timeout timeout'),
    { ...chunk('b', 'timeout'), doc_id: 'doc-2' },
    chunk('c', 'timeout'),
  ]);
  const results = index.search('timeout', { docId: 'doc-1', topK: 1 });
  assert.equal(results.length, 1);
  assert.equal(results[0].chunk_id, 'a');
});
