function getEnv(key: string): string | undefined {
  const g = globalThis as unknown as { Deno?: { env: { get: (k: string) => string | undefined } } };
  return g.Deno?.env.get(key);
}

function getAllowedOrigins(): string[] {
  const configured = (getEnv('ALLOWED_ORIGINS') || '')
    .split(',')
    .map((o: string) => o.trim())
    .filter(Boolean);
  const siteUrl = (getEnv('SITE_URL') || '').trim();
  const allowLocalhost = configured.length === 0 || getEnv('ALLOW_LOCALHOST_CORS') === 'true';

  const localDefaults = allowLocalhost
    ? [
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:4173',
        'http://127.0.0.1:4173',
      ]
    : [];

  return Array.from(new Set([...configured, ...(siteUrl ? [siteUrl] : []), ...localDefaults]));
}

export function isOriginAllowed(req: Request): boolean {
  const origin = req.headers.get('Origin');
  if (!origin) return true; // Non-browser server/cron calls without Origin header
  return getAllowedOrigins().includes(origin);
}

export function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin');
  const allowed = getAllowedOrigins();
  const allowOrigin = origin && allowed.includes(origin) ? origin : allowed[0] || '';

  return {
    ...(allowOrigin ? { 'Access-Control-Allow-Origin': allowOrigin } : {}),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    Vary: 'Origin',
  };
}

export function handleCors(req: Request): Response | null {
  if (!isOriginAllowed(req)) {
    return new Response(
      JSON.stringify({ error: { code: 'ORIGIN_FORBIDDEN', message: 'Origin is not permitted.' } }),
      {
        status: 403,
        headers: { 'Content-Type': 'application/json', Vary: 'Origin' },
      },
    );
  }
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }
  return null;
}

export function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...getCorsHeaders(req),
      'Content-Type': 'application/json',
    },
  });
}

export function errorResponse(
  req: Request,
  code: string,
  message: string,
  status = 400,
  extra: Record<string, unknown> = {},
): Response {
  return jsonResponse(req, { error: { code, message, ...extra } }, status);
}
