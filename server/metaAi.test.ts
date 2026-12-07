import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractTextFromMetaResponse,
  getMetaApiConfig,
  parseGoogleNewsRss,
} from './metaAi';

test('getMetaApiConfig returns null when META_API_KEY and LLAMA_API_KEY are unset or placeholders', () => {
  const prevMeta = process.env.META_API_KEY;
  const prevLlama = process.env.LLAMA_API_KEY;
  try {
    delete process.env.META_API_KEY;
    delete process.env.LLAMA_API_KEY;
    assert.equal(getMetaApiConfig(), null);

    process.env.META_API_KEY = 'MY_META_API_KEY';
    assert.equal(getMetaApiConfig(), null);

    process.env.META_API_KEY = 'llm|test-meta-key-12345';
    const cfg = getMetaApiConfig();
    assert.ok(cfg);
    assert.equal(cfg.apiKey, 'llm|test-meta-key-12345');
    assert.equal(cfg.baseUrl, 'https://api.llama.com/compat/v1');
    assert.equal(cfg.model, 'Llama-4-Maverick-17B-128E-Instruct-FP8');
  } finally {
    if (prevMeta !== undefined) process.env.META_API_KEY = prevMeta;
    else delete process.env.META_API_KEY;
    if (prevLlama !== undefined) process.env.LLAMA_API_KEY = prevLlama;
    else delete process.env.LLAMA_API_KEY;
  }
});

test('extractTextFromMetaResponse handles both OpenAI-compat and native Llama API formats', () => {
  const compatPayload = {
    choices: [{ message: { content: '{"action":"COMPRAR","confidence":84}' } }],
  };
  assert.equal(
    extractTextFromMetaResponse(compatPayload),
    '{"action":"COMPRAR","confidence":84}',
  );

  const nativePayload = {
    completion_message: {
      role: 'assistant',
      content: { type: 'text', text: '{"action":"VENDER","confidence":79}' },
    },
  };
  assert.equal(
    extractTextFromMetaResponse(nativePayload),
    '{"action":"VENDER","confidence":79}',
  );
});

test('parseGoogleNewsRss extracts headlines and URLs safely', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss><channel>
    <item>
      <title><![CDATA[EUR/USD avanza tras decisión del BCE &amp; datos de EE.UU.]]></title>
      <link>https://example.com/news/eurusd</link>
      <pubDate>Sun, 06 Dec 2026 12:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Oro supera resistencia clave</title>
      <link>https://example.com/news/gold</link>
    </item>
  </channel></rss>`;
  const parsed = parseGoogleNewsRss(xml, 5);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].title, 'EUR/USD avanza tras decisión del BCE & datos de EE.UU.');
  assert.equal(parsed[0].uri, 'https://example.com/news/eurusd');
  assert.equal(parsed[1].title, 'Oro supera resistencia clave');
});
