import type { GroundingSourceLink } from '../src/lib/types';

export interface MetaApiConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface LiveCurrencyHeadline {
  title: string;
  uri: string;
  pubDate?: string;
}

const DEFAULT_META_BASE_URL = 'https://api.llama.com/compat/v1';
const DEFAULT_META_MODEL = 'Llama-4-Maverick-17B-128E-Instruct-FP8';
const FALLBACK_META_MODEL = 'Llama-3.3-70B-Instruct';

export function getMetaApiConfig(): MetaApiConfig | null {
  const apiKey =
    process.env.META_API_KEY?.trim() ||
    process.env.LLAMA_API_KEY?.trim() ||
    '';
  if (!apiKey || apiKey === 'MY_META_API_KEY' || apiKey === 'MY_LLAMA_API_KEY') {
    return null;
  }
  const rawBase = process.env.META_API_BASE_URL?.trim() || DEFAULT_META_BASE_URL;
  const baseUrl = rawBase.replace(/\/+$/, '');
  const model = process.env.META_LLAMA_MODEL?.trim() || DEFAULT_META_MODEL;
  return { apiKey, baseUrl, model };
}

export function extractTextFromMetaResponse(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const data = payload as Record<string, unknown>;

  // OpenAI-compatible response shape (api.llama.com/compat/v1/chat/completions)
  if (Array.isArray(data.choices) && data.choices.length > 0) {
    const first = data.choices[0] as Record<string, unknown> | undefined;
    const msg = first?.message as Record<string, unknown> | undefined;
    if (typeof msg?.content === 'string') {
      return msg.content;
    }
    if (Array.isArray(msg?.content)) {
      return msg.content
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
            return (part as { text: string }).text;
          }
          return '';
        })
        .join('');
    }
  }

  // Native Meta Llama API shape (api.llama.com/v1/chat/completions)
  if (data.completion_message && typeof data.completion_message === 'object') {
    const comp = data.completion_message as Record<string, unknown>;
    if (typeof comp.content === 'string') return comp.content;
    if (comp.content && typeof comp.content === 'object') {
      const textVal = (comp.content as { text?: unknown }).text;
      if (typeof textVal === 'string') return textVal;
    }
  }

  return '';
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .trim();
}

export function parseGoogleNewsRss(xml: string, limit = 6): LiveCurrencyHeadline[] {
  const items: LiveCurrencyHeadline[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[1];
    const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(block);
    const linkMatch = /<link>([\s\S]*?)<\/link>/i.exec(block);
    const pubMatch = /<pubDate>([\s\S]*?)<\/pubDate>/i.exec(block);
    const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
    const uri = linkMatch ? decodeXmlEntities(linkMatch[1]) : '';
    const pubDate = pubMatch ? decodeXmlEntities(pubMatch[1]) : undefined;
    if (title && uri.startsWith('http')) {
      items.push({ title, uri, pubDate });
    }
  }
  return items;
}

function buildCurrencySearchQuery(symbol: string, assetName: string): string {
  const upper = symbol.toUpperCase();
  if (upper === 'EUR/USD') return 'EUR/USD Euro Dollar ECB Federal Reserve forex';
  if (upper === 'GBP/USD') return 'GBP/USD British Pound Bank of England forex';
  if (upper === 'USD/JPY') return 'USD/JPY Japanese Yen Bank of Japan forex';
  if (upper === 'XAU/USD') return 'Gold price XAU USD inflation Federal Reserve';
  if (upper === 'BTC-USD') return 'Bitcoin BTC USD crypto market news';
  if (upper === 'ETH-USD') return 'Ethereum ETH USD crypto news';
  if (upper === 'SOL-USD') return 'Solana SOL crypto market news';
  return `${symbol} ${assetName} market financial news`;
}

export async function fetchLiveCurrencyNews(
  symbol: string,
  assetName: string,
  limit = 5,
): Promise<{ headlines: LiveCurrencyHeadline[]; sources: GroundingSourceLink[] }> {
  const query = buildCurrencySearchQuery(symbol, assetName);
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=es-419&gl=US&ceid=US:es-419`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2800);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; VerticeBursatil/1.0)',
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
    });
    if (!res.ok) {
      return { headlines: [], sources: [] };
    }
    const xml = await res.text();
    const headlines = parseGoogleNewsRss(xml, limit);
    const sources: GroundingSourceLink[] = headlines.map((h) => ({
      title: h.title.slice(0, 120),
      uri: h.uri,
    }));
    return { headlines, sources };
  } catch {
    return { headlines: [], sources: [] };
  } finally {
    clearTimeout(timer);
  }
}

export async function callMetaLlamaChat(params: {
  config: MetaApiConfig;
  systemInstruction: string;
  prompt: string;
  temperature?: number;
  maxTokens?: number;
}): Promise<{ text: string; modelUsed: string; latencyMs: number }> {
  const startedAt = Date.now();
  const modelsToTry =
    params.config.model === FALLBACK_META_MODEL
      ? [params.config.model]
      : [params.config.model, FALLBACK_META_MODEL];

  let lastError: Error | null = null;
  for (let i = 0; i < modelsToTry.length; i++) {
    const modelName = modelsToTry[i];
    const endpoint = `${params.config.baseUrl}/chat/completions`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14_000);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.config.apiKey}`,
        },
        body: JSON.stringify({
          model: modelName,
          messages: [
            { role: 'system', content: params.systemInstruction },
            { role: 'user', content: params.prompt },
          ],
          temperature: params.temperature ?? 0.2,
          max_tokens: params.maxTokens ?? 1100,
          response_format: { type: 'json_object' },
        }),
      });

      const rawText = await response.text();
      let jsonBody: unknown = null;
      try {
        jsonBody = JSON.parse(rawText);
      } catch {
        // leave null
      }

      if (!response.ok) {
        const errMsg =
          (jsonBody as { error?: { message?: string } | string })?.error &&
          typeof (jsonBody as { error?: { message?: string } }).error === 'object'
            ? String((jsonBody as { error: { message?: string } }).error.message || rawText)
            : typeof (jsonBody as { error?: unknown })?.error === 'string'
              ? String((jsonBody as { error: string }).error)
              : rawText || `HTTP ${response.status}`;

        // Retry with fallback Meta Llama model only if model identifier was rejected
        const isModelMissing =
          response.status === 404 ||
          errMsg.toLowerCase().includes('model') ||
          errMsg.toLowerCase().includes('not found');
        if (isModelMissing && i < modelsToTry.length - 1) {
          lastError = new Error(errMsg);
          continue;
        }
        throw new Error(`Meta API (${response.status}): ${errMsg.slice(0, 220)}`);
      }

      const text = extractTextFromMetaResponse(jsonBody);
      if (!text.trim()) {
        throw new Error('La API de Meta devolvió una respuesta vacía.');
      }

      return {
        text,
        modelUsed: modelName,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') {
        lastError = new Error('Tiempo de espera agotado al consultar la API de Meta.');
      } else {
        lastError = err instanceof Error ? err : new Error('Error consultando la API de Meta.');
      }
      if (i === modelsToTry.length - 1) {
        throw lastError;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError || new Error('No se pudo obtener respuesta de Meta API.');
}
