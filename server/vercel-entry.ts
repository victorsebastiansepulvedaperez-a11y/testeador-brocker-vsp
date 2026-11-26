import type { IncomingMessage, ServerResponse } from 'node:http';
import { getApiApp } from './app';

function restoreVercelApiPath(req: IncomingMessage) {
  const rawUrl = req.url || '/';
  const parsed = new URL(rawUrl, 'http://localhost');
  const pathParam = parsed.searchParams.get('__path');
  if (pathParam !== null) {
    parsed.searchParams.delete('__path');
    const cleanPath = pathParam.replace(/^\/+/, '');
    const qs = parsed.searchParams.toString();
    req.url = `/api/${cleanPath}${qs ? `?${qs}` : ''}`;
  }
}

export default function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    restoreVercelApiPath(req);
    const { app } = getApiApp();
    return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error interno en el servidor serverless.';
    console.error('[vercel-api] Fatal handler error:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: message }));
  }
}
