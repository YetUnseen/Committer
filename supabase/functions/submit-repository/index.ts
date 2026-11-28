import { errorResponse, handleCors, jsonResponse } from '../_shared/cors.ts';
import { GitHubApiError } from '../_shared/github.ts';
import { enforceRateLimit } from '../_shared/rate-limit.ts';
import { inspectGitHubRepository, resolveUserGitHubIdentity } from '../_shared/repo-inspector.ts';
import { parseGitHubUrl, validatePublicHttpUrl } from '../_shared/repo-logic.ts';
import { getAuthenticatedUser, getServiceClient } from '../_shared/supabase.ts';

Deno.serve(async (req) => {
  const corsRes = handleCors(req);
  if (corsRes) return corsRes;

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return errorResponse(req, 'UNAUTHORIZED', 'Authentication required to submit repositories.', 401);
    }

    const db = getServiceClient();
    const { data: profile, error: profileErr } = await db
      .from('profiles')
      .select('is_suspended')
      .eq('id', user.id)
      .maybeSingle();

    if (profileErr) throw profileErr;
    if (profile?.is_suspended) {
      return errorResponse(req, 'ACCOUNT_SUSPENDED', 'Your account is currently suspended from submitting repositories.', 403);
    }

    const allowed = await enforceRateLimit(`submit:${user.id}`, 10, 300);
    if (!allowed) {
      return errorResponse(req, 'RATE_LIMITED', 'Submission rate limit reached. Please wait a few minutes.', 429);
    }

    const body = await req.json();
    const rawUrl = typeof body?.url === 'string' ? body.url : typeof body?.full_name === 'string' ? body.full_name : '';
    const editorialSummary =
      typeof body?.editorial_summary === 'string' ? body.editorial_summary.trim().slice(0, 280) || null : null;
    const rawWebsite = typeof body?.website_url === 'string' ? body.website_url.trim() : '';
    const customWebsiteUrl = rawWebsite ? validatePublicHttpUrl(rawWebsite) : null;

    if (rawWebsite && !customWebsiteUrl) {
      return errorResponse(
        req,
        'INVALID_WEBSITE_URL',
        'Live demo URL must be a valid public http(s) URL (private/local network addresses are not permitted).',
        400,
      );
    }

    const parsed = parseGitHubUrl(rawUrl);
    if (!parsed) {
      return errorResponse(req, 'INVALID_GITHUB_URL', 'Invalid GitHub repository URL.', 400);
    }

    const { userToken, fallbackToken, githubLogin, isAdmin } = await resolveUserGitHubIdentity(user.id);
    if (!userToken && !isAdmin) {
      return errorResponse(
        req,
        'GITHUB_NOT_CONNECTED',
        'Reconnect your GitHub account so Committer can verify your repository maintainer permissions.',
        401,
      );
    }

    const inspected = await inspectGitHubRepository(parsed.owner, parsed.name, userToken ?? fallbackToken, {
      githubLogin,
      isAdmin,
      hasUserToken: Boolean(userToken),
    });

    if (!inspected.can_manage) {
      return errorResponse(
        req,
        'INSUFFICIENT_REPO_PERMISSION',
        `You must own or hold push/maintainer permissions on ${inspected.full_name} to submit or update its listing.`,
        403,
      );
    }

    if (!inspected.quality.passed) {
      return errorResponse(
        req,
        'QUALITY_CHECK_FAILED',
        inspected.quality.failures[0] || 'Repository did not pass automated quality checks.',
        422,
        { failures: inspected.quality.failures, quality: inspected.quality },
      );
    }

    const { data: existing, error: existingErr } = await db
      .from('repositories')
      .select('id, submitted_by, full_name')
      .eq('github_repository_id', inspected.github_repository_id)
      .maybeSingle();

    if (existingErr) throw existingErr;

    if (existing && existing.submitted_by && existing.submitted_by !== user.id && !isAdmin) {
      return errorResponse(
        req,
        'DUPLICATE_REPOSITORY',
        `${existing.full_name} is already listed on Committer by its original submitter.`,
        409,
        { repository_id: existing.id, full_name: existing.full_name },
      );
    }

    const finalWebsiteUrl = inspected.website_url || customWebsiteUrl;
    const record = {
      github_repository_id: inspected.github_repository_id,
      owner: inspected.owner,
      name: inspected.name,
      owner_avatar_url: inspected.owner_avatar_url,
      description: inspected.description,
      editorial_summary: editorialSummary,
      github_url: inspected.github_url,
      website_url: finalWebsiteUrl,
      primary_language: inspected.primary_language,
      topics: inspected.topics,
      star_count: inspected.star_count,
      fork_count: inspected.fork_count,
      watcher_count: inspected.watcher_count,
      open_issues_count: inspected.open_issues_count,
      license_name: inspected.license_name,
      default_branch: inspected.default_branch,
      readme_content: inspected.readme_content,
      readme_images: inspected.readme_images,
      preview_image: inspected.preview_image,
      feature_highlights: inspected.feature_highlights,
      install_commands: inspected.install_commands,
      code_snippet: inspected.code_snippet,
      archetype: inspected.archetype,
      ingestion_source: 'submission',
      is_fork: inspected.is_fork,
      fork_ahead_by: inspected.fork_ahead_by,
      is_archived: inspected.is_archived,
      last_commit_at: inspected.last_commit_at,
      github_created_at: inspected.github_created_at,
      quality_score: inspected.quality.qualityScore,
      quality_breakdown: inspected.quality.breakdown,
      moderation_status: inspected.quality.moderationStatus,
      moderation_reason:
        inspected.quality.warnings.length > 0 ? inspected.quality.warnings.join(' ') : null,
      github_etag: inspected.github_etag,
      submitted_by: existing?.submitted_by ?? user.id,
      last_synced_at: new Date().toISOString(),
    };

    let savedRepoId: string;
    if (existing) {
      const { data: updated, error: updateErr } = await db
        .from('repositories')
        .update(record)
        .eq('id', existing.id)
        .select('id')
        .single();
      if (updateErr) throw updateErr;
      savedRepoId = updated.id;
    } else {
      const { data: inserted, error: insertErr } = await db
        .from('repositories')
        .insert(record)
        .select('id')
        .single();
      if (insertErr) throw insertErr;
      savedRepoId = inserted.id;

      const { error: snapErr } = await db.from('repository_star_snapshots').insert({
        repository_id: savedRepoId,
        star_count: inspected.star_count,
      });
      if (snapErr) throw snapErr;
    }

    const { error: subErr } = await db.from('submissions').insert({
      user_id: user.id,
      repository_id: savedRepoId,
      status: inspected.quality.moderationStatus,
      notes: existing ? 'Updated existing listing by authorized maintainer' : 'Initial submission',
    });
    if (subErr) throw subErr;

    return jsonResponse(req, {
      repository_id: savedRepoId,
      owner: inspected.owner,
      name: inspected.name,
      moderation_status: inspected.quality.moderationStatus,
      quality_score: inspected.quality.qualityScore,
      updated: Boolean(existing),
    });
  } catch (err) {
    if (err instanceof GitHubApiError) {
      return errorResponse(req, err.code, err.message, err.status);
    }
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return errorResponse(req, 'INTERNAL_ERROR', message, 500);
  }
});
