import { errorResponse, handleCors, jsonResponse } from '../_shared/cors.ts';
import { decryptToken } from '../_shared/crypto.ts';
import { githubFetch, GitHubApiError } from '../_shared/github.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { getAuthenticatedUser, getServiceClient } from '../_shared/supabase.ts';

Deno.serve(async (req) => {
  const corsRes = handleCors(req);
  if (corsRes) return corsRes;

  const db = getServiceClient();
  let currentUserId: string | null = null;

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return errorResponse(req, 'UNAUTHORIZED', 'Sign in with GitHub to star repositories.', 401);
    }
    currentUserId = user.id;

    const { data: profile, error: profileErr } = await db
      .from('profiles')
      .select('is_suspended')
      .eq('id', user.id)
      .maybeSingle();

    if (profileErr) throw profileErr;
    if (profile?.is_suspended) {
      return errorResponse(req, 'ACCOUNT_SUSPENDED', 'Suspended accounts cannot star repositories.', 403);
    }

    const allowed = await enforceRateLimit(`star:${user.id}`, 30, 60);
    if (!allowed) {
      return errorResponse(req, 'RATE_LIMITED', 'Too many star actions. Please slow down briefly.', 429);
    }

    const body = await req.json();
    const repositoryId = typeof body?.repository_id === 'string' ? body.repository_id : '';
    const action = body?.action === 'unstar' ? 'unstar' : body?.action === 'star' ? 'star' : 'toggle';

    if (!repositoryId) {
      return errorResponse(req, 'BAD_REQUEST', 'Missing repository_id.', 400);
    }

    const { data: tokenRow, error: tokenErr } = await db
      .from('github_oauth_tokens')
      .select('encrypted_token, scopes')
      .eq('user_id', user.id)
      .maybeSingle();

    if (tokenErr) throw tokenErr;

    if (!tokenRow?.encrypted_token) {
      return errorResponse(
        req,
        'TOKEN_EXPIRED',
        'GitHub connection is missing or expired. Reconnect GitHub to star repositories.',
        401,
      );
    }

    const scopes: string[] = tokenRow.scopes ?? [];
    const hasStarScope = scopes.includes('public_repo') || scopes.includes('repo');
    if (!hasStarScope) {
      return errorResponse(
        req,
        'INSUFFICIENT_SCOPE',
        'Committer needs the GitHub `public_repo` permission to star repositories on your behalf.',
        403,
      );
    }

    const { data: repo, error: repoErr } = await db
      .from('repositories')
      .select('id, owner, name, star_count')
      .eq('id', repositoryId)
      .maybeSingle();

    if (repoErr) throw repoErr;
    if (!repo) {
      return errorResponse(req, 'NOT_FOUND', 'Repository not found.', 404);
    }

    const token = await decryptToken(tokenRow.encrypted_token);
    const starPath = `/user/starred/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;

    let currentlyStarred = false;
    try {
      const checkRes = await githubFetch<null>(starPath, { token, method: 'GET' });
      currentlyStarred = checkRes.status === 204;
    } catch (err) {
      if (err instanceof GitHubApiError && err.status === 404) {
        currentlyStarred = false;
      } else {
        throw err;
      }
    }

    const shouldStar = action === 'toggle' ? !currentlyStarred : action === 'star';

    if (shouldStar && !currentlyStarred) {
      await githubFetch<null>(starPath, { token, method: 'PUT' });
    } else if (!shouldStar && currentlyStarred) {
      await githubFetch<null>(starPath, { token, method: 'DELETE' });
    }

    const repoMeta = await githubFetch<{ stargazers_count: number }>(
      `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`,
      { token },
    );
    const syncedCount = repoMeta.data?.stargazers_count ?? repo.star_count;

    const { error: updateRepoErr } = await db
      .from('repositories')
      .update({ star_count: syncedCount, last_synced_at: new Date().toISOString() })
      .eq('id', repo.id);
    if (updateRepoErr) throw updateRepoErr;

    if (shouldStar) {
      const { error: starInsertErr } = await db
        .from('repository_stars')
        .upsert({ user_id: user.id, repository_id: repo.id }, { onConflict: 'user_id,repository_id' });
      if (starInsertErr) throw starInsertErr;
    } else {
      const { error: starDeleteErr } = await db
        .from('repository_stars')
        .delete()
        .eq('user_id', user.id)
        .eq('repository_id', repo.id);
      if (starDeleteErr) throw starDeleteErr;
    }

    return jsonResponse(req, {
      starred: shouldStar,
      star_count: syncedCount,
    });
  } catch (err) {
    if (err instanceof GitHubApiError) {
      if (err.code === 'TOKEN_EXPIRED' && currentUserId) {
        await db.from('github_oauth_tokens').delete().eq('user_id', currentUserId);
      }
      return errorResponse(req, err.code, err.message, err.status, { reset_at: err.resetAt });
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return errorResponse(req, 'INTERNAL_ERROR', message, 500);
  }
});
