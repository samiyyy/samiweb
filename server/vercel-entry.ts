import type { IncomingMessage, ServerResponse } from 'node:http';

let cachedApp: ((req: IncomingMessage, res: ServerResponse) => unknown) | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    if (!cachedApp) {
      const mod = await import('./app.ts');
      cachedApp = mod.createApiApp();
    }
    return cachedApp(req, res);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code: unknown }).code)
        : undefined;
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        error: `Server initialization failed${code ? ` (${code})` : ''}: ${message}`,
      })
    );
  }
}
