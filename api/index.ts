import type { IncomingMessage, ServerResponse } from 'node:http';

let appPromise: Promise<typeof import('../src/server/vercel-app.ts').default> | undefined;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    appPromise ??= import('../src/server/vercel-app.ts').then((module) => module.default);
    const app = await appPromise;
    app(req, res);
  } catch (error) {
    appPromise = undefined;
    console.error('API initialization failed:', error);
    const failure = error as { code?: string; message?: string; name?: string };
    // Module resolution failures contain no application credentials.
    const detail = failure.code?.startsWith('ERR_MODULE_') || failure.code === 'ERR_UNKNOWN_BUILTIN_MODULE'
      ? failure.message : undefined;
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'API initialization failed.', code: 'API_STARTUP_FAILED', runtimeCode: failure.code ?? failure.name, detail }));
  }
}
