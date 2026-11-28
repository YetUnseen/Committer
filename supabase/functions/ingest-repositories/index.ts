import { errorResponse, handleCors, jsonResponse } from '../_shared/cors.ts';
import { githubFetch, GitHubApiError } from '../_shared/github.ts';
import {
  buildIngestionSlices,
  normalizeIngestedRepoPayload,
  pickNextIngestionSlices,
  type GitHubSearchRepoItem,
  type IngestionSlice,
} from '../_shared/ingestion-strategy.ts';
import { getAuthenticatedUser, getServiceClient } from '../_shared/supabase.ts';

async function fetchReadmeRawFirst(
  owner: string,
  name: string,
  defaultBranch: string,
  token: string | null,
): Promise<string | null> {
  try {
    const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${encodeURIComponent(defaultBranch)}/README.md`;
    const rawRes = await fetch(rawUrl);
    if (rawRes.ok) {
      const text = await rawRes.text();
      if (text.trim().length > 0) return text.slice(0, 180_000);
    }
  } catch {
    // Fall back to GitHub REST /readme endpoint
  }

  try {
    const apiRes = await githubFetch<string>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/readme`,
      { token, accept: 'application/vnd.github.raw+json' },
    );
    return typeof apiRes.data === 'string' ? apiRes.data.slice(0, 180_000) : null;
  } catch {
    return null;
  }
}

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
        if (profile?.role === 'admin' && !profile?.is_suspended) {
          authorized = true;
        }
      }
    }

    if (!authorized) {
      return errorResponse(req, 'FORBIDDEN', 'Admin or valid cron secret required.', 403);
    }

    const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
    const requestedSliceKey = typeof body?.slice_key === 'string' ? body.slice_key : null;
    const requestedCount = typeof body?.slice_count === 'number' ? Math.max(1, Math.min(4, body.slice_count)) : 2;
    const limitPerSlice = typeof body?.limit_per_slice === 'number' ? Math.max(1, Math.min(20, body.limit_per_slice)) : null;

    let targetSlices: IngestionSlice[];
    if (requestedSliceKey) {
      const match = buildIngestionSlices().find((s) => s.key === requestedSliceKey);
      if (!match) {
        return errorResponse(req, 'INVALID_SLICE', `Unknown ingestion slice: ${requestedSliceKey}`, 400);
      }
      targetSlices = [match];
    } else {
      const { data: recentRuns } = await db
        .from('ingestion_runs')
        .select('slice_key')
        .order('ran_at', { ascending: false })
        .limit(30);

      const recentKeys = (recentRuns || []).map((r) => String(r.slice_key));
      targetSlices = pickNextIngestionSlices(recentKeys, requestedCount);
    }

    const token = Deno.env.get('GITHUB_APP_FALLBACK_TOKEN') ?? null;
    const sliceSummaries: Array<{
      slice_key: string;
      fetched: number;
      upserted: number;
      skipped: number;
      rate_remaining: number | null;
      status: string;
    }> = [];

    for (const slice of targetSlices) {
      let fetchedCount = 0;
      let upsertedCount = 0;
      let skippedCount = 0;
      let rateRemaining: number | null = null;
      let status: 'completed' | 'rate_limited' | 'failed' = 'completed';
      let errorMessage: string | null = null;

      try {
        const perPage = limitPerSlice ?? slice.perPage;
        const searchPath = `/search/repositories?q=${encodeURIComponent(slice.query)}&sort=${slice.sort}&order=desc&per_page=${perPage}`;
        const searchRes = await githubFetch<{ items: GitHubSearchRepoItem[] }>(searchPath, { token });
        rateRemaining = searchRes.rateRemaining;
        const items = Array.isArray(searchRes.data?.items) ? searchRes.data.items : [];
        fetchedCount = items.length;

        for (const item of items) {
          if (item.private || item.archived || item.fork) {
            skippedCount++;
            continue;
          }

          const { data: existing } = await db
            .from('repositories')
            .select('id, submitted_by, editorial_summary, github_etag, last_synced_at')
            .eq('github_repository_id', item.id)
            .maybeSingle();

          // Skip recently synced items unless stale (>12h)
          if (existing?.last_synced_at) {
            const ageHours = (Date.now() - new Date(existing.last_synced_at).getTime()) / 3_600_000;
            if (ageHours < 12) {
              skippedCount++;
              continue;
            }
          }

          const readmeContent = await fetchReadmeRawFirst(
            item.owner.login,
            item.name,
            item.default_branch || 'main',
            token,
          );

          const normalized = normalizeIngestedRepoPayload(item, readmeContent, slice.query, null);
          if (!normalized.quality.passed) {
            skippedCount++;
            continue;
          }

          const payload = {
            ...normalized.record,
            ingestion_source: existing?.submitted_by ? 'submission' : 'github_ingest',
            editorial_summary: existing?.editorial_summary ?? null,
            submitted_by: existing?.submitted_by ?? null,
          };

          const { data: saved, error: upsertErr } = await db
            .from('repositories')
            .upsert(payload, { onConflict: 'github_repository_id' })
            .select('id')
            .single();

          if (upsertErr) {
            skippedCount++;
            continue;
          }

          await db.from('repository_star_snapshots').insert({
            repository_id: saved.id,
            star_count: item.stargazers_count ?? 0,
          });

          upsertedCount++;
        }

        if (rateRemaining !== null && rateRemaining <= 3) {
          status = 'rate_limited';
        }
      } catch (err) {
        if (err instanceof GitHubApiError && err.status === 429) {
          status = 'rate_limited';
          errorMessage = err.message;
        } else {
          status = 'failed';
          errorMessage = err instanceof Error ? err.message : 'Slice ingestion error';
        }
      }

      await db.from('ingestion_runs').insert({
        slice_key: slice.key,
        query: slice.query,
        fetched_count: fetchedCount,
        upserted_count: upsertedCount,
        skipped_count: skippedCount,
        rate_remaining: rateRemaining,
        status,
        error_message: errorMessage,
      });

      sliceSummaries.push({
        slice_key: slice.key,
        fetched: fetchedCount,
        upserted: upsertedCount,
        skipped: skippedCount,
        rate_remaining: rateRemaining,
        status,
      });

      if (status === 'rate_limited') break;
    }

    return jsonResponse(req, { slices: sliceSummaries });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    return errorResponse(req, 'INTERNAL_ERROR', message, 500);
  }
});
