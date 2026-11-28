// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptToken, decryptToken } from '../../../supabase/functions/_shared/crypto';
import { githubFetch, GitHubApiError } from '../../../supabase/functions/_shared/github';
import { handleCors, isOriginAllowed } from '../../../supabase/functions/_shared/cors';

describe('Server-side AES-256-GCM token encryption, GitHub REST API, and CORS hardening', () => {
  const envStore: Record<string, string> = {};

  beforeEach(() => {
    vi.restoreAllMocks();
    for (const k of Object.keys(envStore)) delete envStore[k];
    envStore.GITHUB_TOKEN_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    (globalThis as unknown as { Deno: { env: { get: (key: string) => string | undefined } } }).Deno = {
      env: { get: (k: string) => envStore[k] },
    };
  });

  it('encrypts and decrypts GitHub OAuth tokens with AES-256-GCM and rejects tampered ciphertext', async () => {
    const token = 'gho_exampleSuperSecretToken12345';
    const cipher = await encryptToken(token);
    expect(cipher).not.toContain(token);
    expect(cipher.split('.')).toHaveLength(2);

    const decrypted = await decryptToken(cipher);
    expect(decrypted).toBe(token);

    const [iv, body] = cipher.split('.');
    const tampered = `${iv}.${body.slice(0, -2)}AA`;
    await expect(decryptToken(tampered)).rejects.toThrow();
  });

  it('sends Content-Length: 0 on PUT, handles 304 ETag, 401 expiry, and secondary Retry-After rate limits', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    // 1. PUT /user/starred/... includes Content-Length: 0 & X-GitHub-Api-Version: 2022-11-28
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status: 204,
        headers: { 'X-OAuth-Scopes': 'read:user, public_repo', 'X-RateLimit-Remaining': '4999' },
      }),
    );

    const putRes = await githubFetch<null>('/user/starred/acme/tool', { token: 'tok', method: 'PUT' });
    expect(putRes.status).toBe(204);
    expect(putRes.scopes).toEqual(['read:user', 'public_repo']);
    const [, init] = fetchMock.mock.calls[0];
    expect((init.headers as Record<string, string>)['Content-Length']).toBe('0');
    expect((init.headers as Record<string, string>)['X-GitHub-Api-Version']).toBe('2022-11-28');

    // 2. 304 Not Modified via ETag
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 304, headers: { ETag: '"etag-v2"' } }));
    const etagRes = await githubFetch('/repos/acme/tool', { etag: '"etag-v1"' });
    expect(etagRes.notModified).toBe(true);
    expect(etagRes.etag).toBe('"etag-v2"');

    // 3. 401 throws TOKEN_EXPIRED
    fetchMock.mockResolvedValueOnce(new Response('Bad credentials', { status: 401 }));
    await expect(githubFetch('/user', { token: 'expired' })).rejects.toMatchObject({
      code: 'TOKEN_EXPIRED',
      status: 401,
    });

    // 4. 403 secondary rate limit with Retry-After throws 429 GITHUB_RATE_LIMITED
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }), {
        status: 403,
        headers: { 'Retry-After': '60' },
      }),
    );
    await expect(githubFetch('/repos/acme/tool')).rejects.toBeInstanceOf(GitHubApiError);

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'You have exceeded a secondary rate limit.' }), {
        status: 403,
        headers: { 'Retry-After': '60' },
      }),
    );
    await expect(githubFetch('/repos/acme/tool')).rejects.toMatchObject({
      code: 'GITHUB_RATE_LIMITED',
      status: 429,
    });
  });

  it('locks production CORS to ALLOWED_ORIGINS and rejects localhost & unknown origins', async () => {
    envStore.ALLOWED_ORIGINS = 'https://committer.vercel.app';

    const allowedReq = new Request('https://fn.supabase.co/test', {
      headers: { Origin: 'https://committer.vercel.app' },
    });
    const localhostReq = new Request('https://fn.supabase.co/test', {
      headers: { Origin: 'http://localhost:5173' },
    });
    const evilReq = new Request('https://fn.supabase.co/test', {
      headers: { Origin: 'https://evil.example.com' },
    });

    expect(isOriginAllowed(allowedReq)).toBe(true);
    expect(isOriginAllowed(localhostReq)).toBe(false);
    expect(isOriginAllowed(evilReq)).toBe(false);

    const blocked = handleCors(evilReq);
    expect(blocked?.status).toBe(403);
    expect(blocked?.headers.get('Vary')).toBe('Origin');

    envStore.ALLOW_LOCALHOST_CORS = 'true';
    expect(isOriginAllowed(localhostReq)).toBe(true);
  });
});
