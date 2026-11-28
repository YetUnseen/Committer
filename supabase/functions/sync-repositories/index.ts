import { errorResponse, handleCors, jsonResponse } from '../_shared/cors.ts';
import { githubFetch, GitHubApiError } from '../_shared/github.ts';
import { getAuthenticatedUser, getServiceClient } from '../_shared/supabase.ts';

Deno.serve(async (req) => {
  const corsRes = handleCors(req);
  if (corsRes) return corsRes;

  try {
    const db = getServiceClient();
    const cronSecret = Deno.env.get('SYNC_CRON_SECRET');
    const authHeader = req.headers.get('Authorization') || '';

    let authorized = false;
    if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
      authorized = true;
    } else {
      const user = await getAuthenticatedUser(req);
      if (user) {
        const { data: profile } = await db
          .from('profiles')
          .select('role, is_suspended')
          .eq('id', user.id)
          .maybeSingle();
        if (profile?.role === 'admin' && !profile?.is_suspended) authorized = true;
      }
    }

    if (!authorized) {
      return errorResponse(req, 'FORBIDDEN', 'Admin or valid cron secret required.', 403);
    }

    const { data: repos, error: listErr } = await db
      .from('repositories')
      .select('id, owner, name, github_etag, star_count')
      .neq('moderation_status', 'rejected')
      .order('last_synced_at', { ascending: true })
      .limit(25);

    if (listErr) throw listErr;

    const token = Deno.env.get('GITHUB_APP_FALLBACK_TOKEN') ?? null;
    let updatedCount = 0;
    let unchangedCount = 0;
    let unavailableCount = 0;

    for (const repo of repos || []) {
      try {
        const res = await githubFetch<{
          name: string;
          owner: { login: string; avatar_url?: string };
          description: string | null;
          language: string | null;
          topics?: string[];
          stargazers_count: number;
          forks_count: number;
          subscribers_count?: number;
          watchers_count: number;
          open_issues_count?: number;
          archived: boolean;
          pushed_at: string | null;
        }>(`/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`, {
          token,
          etag: repo.github_etag,
        });

        if (res.notModified) {
          unchangedCount++;
          const { error: touchErr } = await db
            .from('repositories')
            .update({ last_synced_at: new Date().toISOString() })
            .eq('id', repo.id);
          if (touchErr) throw touchErr;
          continue;
        }

        const gh = res.data;
        const { error: updateErr } = await db
          .from('repositories')
          .update({
            owner: gh.owner?.login || repo.owner,
            name: gh.name || repo.name,
            owner_avatar_url: gh.owner?.avatar_url || null,
            description: gh.description,
            primary_language: gh.language,
            topics: Array.isArray(gh.topics) ? gh.topics.map((t) => t.toLowerCase()) : [],
            star_count: gh.stargazers_count,
            fork_count: gh.forks_count,
            watcher_count: gh.subscribers_count ?? gh.watchers_count ?? 0,
            open_issues_count: gh.open_issues_count ?? 0,
            is_archived: gh.archived,
            last_commit_at: gh.pushed_at,
            github_etag: res.etag,
            last_synced_at: new Date().toISOString(),
          })
          .eq('id', repo.id);
        if (updateErr) throw updateErr;

        const { error: bmErr } = await db
          .from('bookmarks')
          .update({
            availability_status: gh.archived ? 'archived' : 'available',
            last_checked_at: new Date().toISOString(),
          })
          .eq('repository_id', repo.id);
        if (bmErr) throw bmErr;

        const { error: snapErr } = await db.from('repository_star_snapshots').insert({
          repository_id: repo.id,
          star_count: gh.stargazers_count,
        });
        if (snapErr) throw snapErr;

        updatedCount++;
      } catch (err) {
        if (err instanceof GitHubApiError && (err.status === 404 || err.status === 451)) {
          unavailableCount++;
          await db
            .from('repositories')
            .update({
              moderation_status: 'flagged',
              moderation_reason:
                err.status === 451
                  ? 'Upstream repository is legally unavailable on GitHub.'
                  : 'Upstream repository not found on GitHub (deleted or made private).',
              last_synced_at: new Date().toISOString(),
            })
            .eq('id', repo.id);
          await db
            .from('bookmarks')
            .update({
              availability_status: 'unavailable',
              last_checked_at: new Date().toISOString(),
            })
            .eq('repository_id', repo.id);
          continue;
        }
        if (err instanceof GitHubApiError && err.status === 429) {
          break;
        }
      }
    }

    return jsonResponse(req, { updated: updatedCount, unchanged: unchangedCount, unavailable: unavailableCount });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return errorResponse(req, 'INTERNAL_ERROR', message, 500);
  }
});
