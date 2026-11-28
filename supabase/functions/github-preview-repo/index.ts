import { errorResponse, handleCors, jsonResponse } from '../_shared/cors.ts';
import { GitHubApiError } from '../_shared/github.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { inspectGitHubRepository, resolveUserGitHubIdentity } from '../_shared/repo-inspector.ts';
import { parseGitHubUrl } from '../_shared/repo-logic.ts';
import { getAuthenticatedUser, getServiceClient } from '../_shared/supabase.ts';

Deno.serve(async (req) => {
  const corsRes = handleCors(req);
  if (corsRes) return corsRes;

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return errorResponse(req, 'UNAUTHORIZED', 'Please sign in with GitHub to inspect and submit repositories.', 401);
    }

    const allowed = await enforceRateLimit(`preview:${user.id}`, 20, 60);
    if (!allowed) {
      return errorResponse(req, 'RATE_LIMITED', 'Too many repository inspection requests. Please wait a minute.', 429);
    }

    const body = await req.json();
    const rawInput = typeof body?.url === 'string' ? body.url : typeof body?.full_name === 'string' ? body.full_name : '';
    const parsed = parseGitHubUrl(rawInput);

    if (!parsed) {
      return errorResponse(
        req,
        'INVALID_GITHUB_URL',
        'Please enter a valid GitHub repository URL (e.g. https://github.com/owner/repository).',
        400,
      );
    }

    const { userToken, fallbackToken, githubLogin, isAdmin } = await resolveUserGitHubIdentity(user.id);
    const inspected = await inspectGitHubRepository(parsed.owner, parsed.name, userToken ?? fallbackToken, {
      githubLogin,
      isAdmin,
      hasUserToken: Boolean(userToken),
    });

    const db = getServiceClient();
    const { data: existing, error: existingErr } = await db
      .from('repositories')
      .select('id, full_name, submitted_by, moderation_status')
      .eq('github_repository_id', inspected.github_repository_id)
      .maybeSingle();

    if (existingErr) throw existingErr;

    return jsonResponse(req, {
      preview: inspected,
      duplicate: existing
        ? {
            exists: true,
            repository_id: existing.id,
            full_name: existing.full_name,
            moderation_status: existing.moderation_status,
            is_owner_submitter: existing.submitted_by === user.id,
          }
        : {
            exists: false,
            is_owner_submitter: false,
          },
    });
  } catch (err) {
    if (err instanceof GitHubApiError) {
      return errorResponse(req, err.code, err.message, err.status, { reset_at: err.resetAt });
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return errorResponse(req, 'INTERNAL_ERROR', message, 500);
  }
});
