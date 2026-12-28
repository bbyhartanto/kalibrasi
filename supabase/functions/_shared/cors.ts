export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

const ALLOWED_REDIRECT_BASES = new Set([
  'https://das.tempa.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5174',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
]);

export function resolveSafeRedirectBase(raw?: string | null): string {
  const fallback = Deno.env.get('APP_BASE_URL')?.trim() || 'https://das.tempa.dev';
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = new URL(raw.trim());
    const origin = parsed.origin;
    if (ALLOWED_REDIRECT_BASES.has(origin)) {
      return origin;
    }
  } catch {
    // ignore malformed URL
  }
  return fallback;
}
