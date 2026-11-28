import { errorResponse, handleCors, jsonResponse } from '../_shared/cors.ts';
import { decryptToken, encryptToken } from '../_shared/crypto.ts';
import { githubFetch, GitHubApiError } from '../_shared/github.ts';
import { getAuthenticatedUser, getServiceClient } from '../_shared/supabase.ts';

Deno.serve(async (req) => {
  const corsRes = handleCors(req);
  if (corsRes) return corsRes;

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return errorResponse(req, 'UNAUTHORIZED', 'Authentication required.', 401);
    }

    const db = getServiceClient();

    if (req.method === 'GET') {
      const { data, error } = await db
        .from('github_oauth_tokens')
        .select('scopes, github_login, updated_at')
        .eq('user_id', user.id)
        .maybeSingle();

      if (error) throw error;

      return jsonResponse(req, {
        connected: Boolean(data),
        scopes: data?.scopes ?? [],
        github_login: data?.github_login ?? null,
        has_star_scope: Boolean(data?.scopes?.some((s: string) => s === 'public_repo' || s === 'repo')),
        updated_at: data?.updated_at ?? null,
      });
    }

    if (req.method === 'DELETE') {
      const clientId = Deno.env.get('GITHUB_CLIENT_ID');
      const clientSecret = Deno.env.get('GITHUB_CLIENT_SECRET');

      if (clientId && clientSecret) {
        const { data: existingToken } = await db
          .from('github_oauth_tokens')
          .select('encrypted_token')
          .eq('user_id', user.id)
          .maybeSingle();

        if (existingToken?.encrypted_token) {
          try {
            const plain = await decryptToken(existingToken.encrypted_token);
            const basic = btoa(`${clientId}:${clientSecret}`);
            await fetch(`https://api.github.com/applications/${encodeURIComponent(clientId)}/token`, {
              method: 'DELETE',
              headers: {
                Authorization: `Basic ${basic}`,
                Accept: 'application/vnd.github+json',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ access_token: plain }),
            });
          } catch {
            // Proceed to local deletion even if upstream token was already revoked
          }
        }
      }

      const { error: deleteErr } = await db.from('github_oauth_tokens').delete().eq('user_id', user.id);
      if (deleteErr) throw deleteErr;

      return jsonResponse(req, { connected: false, scopes: [] });
    }

    if (req.method === 'POST') {
      const body = await req.json();
      const providerToken = typeof body?.provider_token === 'string' ? body.provider_token.trim() : '';
      if (!providerToken) {
        return errorResponse(req, 'BAD_REQUEST', 'Missing provider_token.', 400);
      }

      const ghUserRes = await githubFetch<{
        id: number;
        login: string;
        name: string | null;
        avatar_url: string;
        bio: string | null;
      }>('/user', { token: providerToken });

      const ghUser = ghUserRes.data;
      const encrypted = await encryptToken(providerToken);

      const { error: tokenErr } = await db.from('github_oauth_tokens').upsert({
        user_id: user.id,
        encrypted_token: encrypted,
        scopes: ghUserRes.scopes,
        github_login: ghUser.login,
        updated_at: new Date().toISOString(),
      });
      if (tokenErr) throw tokenErr;

      // Reassign any stale profile row that previously held this GitHub username before upsert
      const { data: conflicting } = await db
        .from('profiles')
        .select('id')
        .eq('github_username', ghUser.login)
        .neq('id', user.id)
        .maybeSingle();

      if (conflicting) {
        await db
          .from('profiles')
          .update({ github_username: `${ghUser.login}-${conflicting.id.slice(0, 6)}` })
          .eq('id', conflicting.id);
      }

      const { error: profileErr } = await db.from('profiles').upsert({
        id: user.id,
        github_id: ghUser.id,
        github_username: ghUser.login,
        display_name: ghUser.name || ghUser.login,
        avatar_url: ghUser.avatar_url,
        bio: ghUser.bio,
      });
      if (profileErr) throw profileErr;

      return jsonResponse(req, {
        connected: true,
        scopes: ghUserRes.scopes,
        github_login: ghUser.login,
        has_star_scope: ghUserRes.scopes.some((s) => s === 'public_repo' || s === 'repo'),
      });
    }

    return errorResponse(req, 'METHOD_NOT_ALLOWED', 'Method not allowed.', 405);
  } catch (err) {
    if (err instanceof GitHubApiError) {
      return errorResponse(req, err.code, err.message, err.status);
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return errorResponse(req, 'INTERNAL_ERROR', message, 500);
  }
});
