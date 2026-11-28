// Run like compare-slots.test.ts: bundle with esbuild, then `node --test` the output.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_OLLAMA_URL, normalizeOllamaUrl } from './ollama';
import { resolveModelPrice } from './model-pricing';

test('blank means the default local server', () => {
  assert.equal(normalizeOllamaUrl(''), DEFAULT_OLLAMA_URL);
  assert.equal(normalizeOllamaUrl('   '), DEFAULT_OLLAMA_URL);
});

test('pasted URLs reduce to the base URL', () => {
  assert.equal(normalizeOllamaUrl('http://localhost:11434/'), 'http://localhost:11434');
  assert.equal(normalizeOllamaUrl('http://localhost:11434/v1'), 'http://localhost:11434');
  assert.equal(normalizeOllamaUrl('http://localhost:11434/api/'), 'http://localhost:11434');
  assert.equal(normalizeOllamaUrl('192.168.1.20:11434'), 'http://192.168.1.20:11434');
  assert.equal(
    normalizeOllamaUrl(' https://ai.example.com/ollama/v1 '),
    'https://ai.example.com/ollama'
  );
});

test('anything that is not a plain http(s) URL is rejected', () => {
  assert.equal(normalizeOllamaUrl('ftp://localhost:11434'), undefined);
  assert.equal(normalizeOllamaUrl('http://user:secret@localhost:11434'), undefined);
  assert.equal(normalizeOllamaUrl('http://'), undefined);
});

test('Ollama answers are free; other providers still come from the price table', () => {
  const table = { 'openai/gpt-5': { input: 1, output: 2 } };
  assert.deepEqual(resolveModelPrice(table, 'qwen3:0.6b', 'ollama'), { input: 0, output: 0 });
  assert.deepEqual(resolveModelPrice(table, 'gpt-5', 'openai'), { input: 1, output: 2 });
});
