import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('Security audit assertions across migrations, Edge Functions, and Vercel config', () => {
  const rlsSql = read('supabase/migrations/0002_rls_and_policies.sql');
  const upgradeSql = read('supabase/migrations/0004_product_transformation.sql');
  const publicFirstSql = read('supabase/migrations/0005_public_first_ingestion.sql');
  const corsTs = read('supabase/functions/_shared/cors.ts');
  const rateLimitTs = read('supabase/functions/_shared/rate-limit.ts');
  const githubTs = read('supabase/functions/_shared/github.ts');
  const inspectorTs = read('supabase/functions/_shared/repo-inspector.ts');
  const submitTs = read('supabase/functions/submit-repository/index.ts');
  const starTs = read('supabase/functions/github-star/index.ts');
  const vercelJson = read('vercel.json');

  it('enforces Row Level Security on every database table and blocks direct interaction/preference tampering', () => {
    const tables = [
      'profiles',
      'github_oauth_tokens',
      'repositories',
      'repository_star_snapshots',
      'bookmarks',
      'repository_stars',
      'user_interactions',
      'user_preferences',
      'submissions',
      'moderation_logs',
      'api_rate_limits',
    ];
    for (const tbl of tables) {
      expect(rlsSql).toContain(`alter table public.${tbl} enable row level security;`);
    }
    expect(upgradeSql).toContain('alter table public.stack_collections enable row level security;');
    expect(upgradeSql).toContain('alter table public.repository_exposures enable row level security;');
    expect(publicFirstSql).toContain('alter table public.ingestion_runs enable row level security;');
    expect(publicFirstSql).toContain('revoke all on table public.ingestion_runs from public, anon, authenticated;');

    expect(rlsSql).not.toContain('create policy "Users insert own interactions"');
    expect(rlsSql).not.toContain('create policy "Users manage own preferences"');
    expect(rlsSql).toContain('revoke all on table public.github_oauth_tokens from public, anon, authenticated;');
    expect(rlsSql).toContain('revoke all on table public.api_rate_limits from public, anon, authenticated;');
  });

  it('protects privileged profile columns and restricts server-only tables & rate-limit RPC', () => {
    expect(rlsSql).toContain('trg_protect_profile_privileged_columns');
    expect(rlsSql).toContain('not public.is_admin()');
    expect(upgradeSql).toContain('revoke all on function public.check_rate_limit(text, integer, integer) from public, anon, authenticated;');
    expect(upgradeSql).toContain('grant execute on function public.check_rate_limit(text, integer, integer) to service_role;');
    expect(upgradeSql).toContain('revoke all on function public.admin_moderate_repository(uuid, text, text) from public, anon;');
    expect(upgradeSql).toContain('revoke all on function public.admin_set_user_suspension(uuid, boolean, text) from public, anon;');
  });

  it('enforces production CORS lock, GitHub REST compliance, fallback token isolation, and Vercel CSP', () => {
    expect(corsTs).not.toContain("'Access-Control-Allow-Origin': '*'");
    expect(corsTs).toContain('ALLOW_LOCALHOST_CORS');
    expect(corsTs).toContain('ORIGIN_FORBIDDEN');
    expect(rateLimitTs).toContain("db.rpc('check_rate_limit'");
    expect(githubTs).toContain("headers['Content-Length'] = '0'");
    expect(githubTs).toContain('Retry-After');
    expect(inspectorTs).toContain('if (!caller.hasUserToken) return false;');
    expect(submitTs).toContain('INSUFFICIENT_REPO_PERMISSION');
    expect(submitTs).toContain('validatePublicHttpUrl');
    expect(starTs).toContain('ACCOUNT_SUSPENDED');
    expect(starTs).toContain('INSUFFICIENT_SCOPE');
    expect(vercelJson).toContain('Content-Security-Policy');
    expect(vercelJson).toContain('https://api.github.com');
    expect(vercelJson).toContain('https://raw.githubusercontent.com');
    expect(vercelJson).toContain('manifest\\\\.webmanifest');
  });
});
