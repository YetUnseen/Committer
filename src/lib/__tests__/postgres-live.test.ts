// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const ROOT = process.cwd();
const readSql = (file: string) => fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', file), 'utf8');

describe('Live PostgreSQL Migrations, RLS, Triggers & RPC Contract Verification (PGlite)', () => {
  let db: PGlite;

  const USER_A = '11111111-1111-4111-8111-111111111111';
  const USER_B = '22222222-2222-4222-8222-222222222222';
  const ADMIN_ID = '33333333-3333-4333-8333-333333333333';
  const REPO_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const REPO_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  async function asRole<T>(
    role: 'anon' | 'authenticated' | 'service_role',
    uid: string | null,
    fn: () => Promise<T>,
  ): Promise<T> {
    await db.exec('begin');
    try {
      await db.exec(`set local role ${role}`);
      if (uid) {
        await db.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid]);
      } else {
        await db.exec(`select set_config('request.jwt.claim.sub', '', true)`);
      }
      const res = await fn();
      await db.exec('commit');
      return res;
    } catch (err) {
      await db.exec('rollback');
      throw err;
    }
  }

  async function expectSqlRejects(
    role: 'anon' | 'authenticated' | 'service_role',
    uid: string | null,
    sql: string,
    params: unknown[],
    pattern: RegExp,
  ) {
    await expect(asRole(role, uid, () => db.query(sql, params))).rejects.toThrow(pattern);
  }

  beforeAll(async () => {
    db = new PGlite({ extensions: { pgcrypto } });

    await db.exec(`
      do $$ begin
        if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
        if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
      end $$;

      create schema if not exists auth;
      create table if not exists auth.users (
        id uuid primary key,
        email text,
        raw_user_meta_data jsonb default '{}'::jsonb
      );
      create or replace function auth.uid()
      returns uuid
      language sql
      stable
      as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;

      grant usage on schema public, auth to anon, authenticated, service_role;
      alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
      alter default privileges in schema public grant select on tables to anon;
    `);

    await db.exec(readSql('0001_initial_schema.sql'));
    await db.exec(readSql('0002_rls_and_policies.sql'));
    await db.exec(readSql('0003_functions_and_feed.sql'));
    await db.exec(readSql('0004_product_transformation.sql'));
    await db.exec(readSql('0005_public_first_ingestion.sql'));
  });

  afterAll(async () => {
    await db.close();
  });

  it('runs handle_new_user trigger cleanly including github_username collision fallback', async () => {
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data) values
        ($1, 'alice@example.com', '{"user_name":"alice","provider_id":"101","full_name":"Alice Dev","avatar_url":"https://avatars.githubusercontent.com/u/101"}'::jsonb),
        ($2, 'bob@example.com', '{"user_name":"bob","provider_id":"102","full_name":"Bob Dev"}'::jsonb),
        ($3, 'admin@example.com', '{"user_name":"admin","provider_id":"103","full_name":"Admin"}'::jsonb)`,
      [USER_A, USER_B, ADMIN_ID],
    );

    const COLLISION_USER = '44444444-4444-4444-8444-444444444444';
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data) values ($1, 'newalice@example.com', '{"user_name":"alice","provider_id":"104"}'::jsonb)`,
      [COLLISION_USER],
    );

    const { rows } = await db.query<{ github_username: string }>(
      `select github_username from public.profiles where id = $1`,
      [COLLISION_USER],
    );
    expect(rows[0].github_username).toBe('alice-444444');

    await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN_ID]);
  });

  it('enforces RLS & blocks cross-user access, token leaks, privilege escalation, and interaction tampering', async () => {
    await db.query(
      `insert into public.github_oauth_tokens (user_id, encrypted_token, scopes, github_login) values ($1, 'iv.cipher', array['public_repo'], 'alice')`,
      [USER_A],
    );

    await expectSqlRejects('authenticated', USER_A, `select * from public.github_oauth_tokens`, [], /permission denied/i);
    await expectSqlRejects('anon', null, `select * from public.github_oauth_tokens`, [], /permission denied/i);
    await expectSqlRejects('authenticated', USER_A, `select * from public.api_rate_limits`, [], /permission denied/i);
    await expectSqlRejects('authenticated', USER_A, `select * from public.ingestion_runs`, [], /permission denied/i);
    await expectSqlRejects('anon', null, `select * from public.ingestion_runs`, [], /permission denied/i);

    await expectSqlRejects(
      'authenticated',
      USER_A,
      `update public.profiles set role = 'admin' where id = $1`,
      [USER_A],
      /Insufficient privileges/i,
    );
    await expectSqlRejects(
      'authenticated',
      USER_A,
      `update public.profiles set is_suspended = true where id = $1`,
      [USER_A],
      /Insufficient privileges/i,
    );

    await db.query(
      `insert into public.repositories (
        id, github_repository_id, owner, name, owner_avatar_url, description, github_url, website_url, primary_language, topics,
        star_count, fork_count, watcher_count, open_issues_count, license_name, default_branch, readme_content,
        install_commands, code_snippet, archetype, ingestion_source, quality_score, moderation_status, submitted_by
      ) values
      ($1, 9001, 'alice', 'rust-cli', 'https://avatars.githubusercontent.com/u/101', 'Fast Rust CLI tool', 'https://github.com/alice/rust-cli', 'https://rustcli.dev', 'Rust', array['cli','rust'], 42, 4, 3, 7, 'MIT', 'main', '# Rust CLI\nFull docs here.', array['git clone https://github.com/alice/rust-cli.git'], 'fn main() {}', 'cli', 'submission', 88, 'approved', $3),
      ($2, 9002, 'bob', 'go-web', null, 'Go web framework', 'https://github.com/bob/go-web', null, 'Go', array['web','go'], 320, 25, 12, 19, 'Apache-2.0', 'main', '# Go Web\nDocs.', array['git clone https://github.com/bob/go-web.git'], 'package main', 'web_app', 'github_ingest', 82, 'approved', null)`,
      [REPO_1, REPO_2, USER_A],
    );

    await expectSqlRejects(
      'authenticated',
      USER_A,
      `insert into public.user_interactions (user_id, repository_id, interaction_type, weight) values ($1, $2, 'star', 3.0)`,
      [USER_A, REPO_1],
      /row-level security/i,
    );
    await expectSqlRejects(
      'authenticated',
      USER_A,
      `insert into public.user_preferences (user_id, kind, tag, affinity_score) values ($1, 'language', 'rust', 20)`,
      [USER_A],
      /row-level security/i,
    );
    await expectSqlRejects(
      'authenticated',
      USER_A,
      `select public.check_rate_limit('k', 5, 60)`,
      [],
      /permission denied/i,
    );

    await asRole('service_role', null, async () => {
      const r1 = await db.query<{ check_rate_limit: boolean }>(`select public.check_rate_limit('test:bucket', 2, 60)`);
      const r2 = await db.query<{ check_rate_limit: boolean }>(`select public.check_rate_limit('test:bucket', 2, 60)`);
      const r3 = await db.query<{ check_rate_limit: boolean }>(`select public.check_rate_limit('test:bucket', 2, 60)`);
      expect(r1.rows[0].check_rate_limit).toBe(true);
      expect(r2.rows[0].check_rate_limit).toBe(true);
      expect(r3.rows[0].check_rate_limit).toBe(false);
    });

    await asRole('authenticated', USER_A, async () => {
      const { rows: cols } = await db.query<{ id: string }>(
        `insert into public.stack_collections (user_id, name) values ($1, 'Daily Tools') returning id`,
        [USER_A],
      );
      await db.query(`insert into public.bookmarks (user_id, repository_id, collection_id) values ($1, $2, $3)`, [
        USER_A,
        REPO_1,
        cols[0].id,
      ]);
    });

    await asRole('authenticated', USER_B, async () => {
      const { rows: bms } = await db.query(`select * from public.bookmarks`);
      const { rows: cols } = await db.query(`select * from public.stack_collections`);
      expect(bms).toHaveLength(0);
      expect(cols).toHaveLength(0);
    });
  });

  it('executes every RPC (anon + authenticated feed tabs, search, facets, interactions, impressions, creator analytics, admin)', async () => {
    // Anonymous role can browse feeds, search, and related repositories with zero login
    await asRole('anon', null, async () => {
      for (const tab of ['for_you', 'fresh', 'trending']) {
        const { rows } = await db.query<{
          id: string;
          open_issues_count: number;
          ingestion_source: string;
          owner_avatar_url: string;
        }>(`select * from public.get_discovery_feed($1, 12, 0, '{}'::uuid[], null)`, [tab]);
        expect(rows.length).toBeGreaterThanOrEqual(1);
        expect(typeof rows[0].open_issues_count).toBe('number');
        expect(['github_ingest', 'submission']).toContain(rows[0].ingestion_source);
        expect(rows[0].owner_avatar_url).toContain('http');
      }

      const anonSearch = await db.query<{ full_name: string; open_issues_count: number }>(
        `select * from public.search_repositories('go', null, null, null, null, null, null, null, null, null, 'stars', 20, 0)`,
      );
      expect(anonSearch.rows[0].full_name).toBe('bob/go-web');
      expect(anonSearch.rows[0].open_issues_count).toBe(19);
    });

    await asRole('authenticated', USER_A, async () => {
      await db.query(`select public.save_user_interests(array['rust','cli'], true)`);
      await db.query(`select public.record_user_interaction($1, 'readme_open')`, [REPO_1]);
      await db.query(`select public.record_feed_impressions(array[$1::uuid, $2::uuid])`, [REPO_1, REPO_2]);

      for (const tab of ['for_you', 'fresh', 'trending']) {
        const { rows } = await db.query<{
          id: string;
          has_readme: boolean;
          star_growth_7d: number;
          feed_reason: string;
          rank_score: string;
        }>(`select * from public.get_discovery_feed($1, 12, 0, '{}'::uuid[], null)`, [tab]);
        expect(rows.length).toBeGreaterThanOrEqual(1);
        expect(typeof rows[0].has_readme).toBe('boolean');
        expect(typeof rows[0].star_growth_7d).toBe('number');
        expect(rows[0].feed_reason.length).toBeGreaterThan(0);
      }

      const searchRes = await db.query<{ full_name: string; total_count: number }>(
        `select * from public.search_repositories('rust', null, null, 'alice', null, null, null, null, null, null, 'relevance', 20, 0)`,
      );
      expect(searchRes.rows).toHaveLength(1);
      expect(searchRes.rows[0].full_name).toBe('alice/rust-cli');
      expect(searchRes.rows[0].total_count).toBe(1);

      const facetsRes = await db.query<{ get_search_facets: { languages: unknown[]; topics: unknown[] } }>(
        `select public.get_search_facets()`,
      );
      expect(facetsRes.rows[0].get_search_facets.languages.length).toBeGreaterThan(0);

      const relRes = await db.query(`select * from public.get_related_repositories($1, 4)`, [REPO_1]);
      expect(relRes.rows).toHaveLength(1);

      const creatorRes = await db.query<{
        full_name: string;
        platform_impressions: number;
        platform_readme_opens: number;
        platform_stack_saves: number;
      }>(`select * from public.get_creator_dashboard()`);
      expect(creatorRes.rows).toHaveLength(1);
      expect(creatorRes.rows[0].full_name).toBe('alice/rust-cli');
      expect(creatorRes.rows[0].platform_impressions).toBe(1);
      expect(creatorRes.rows[0].platform_readme_opens).toBe(1);
      expect(creatorRes.rows[0].platform_stack_saves).toBe(1);
    });

    await expectSqlRejects(
      'authenticated',
      USER_A,
      `select public.admin_moderate_repository($1, 'reject', 'nope')`,
      [REPO_2],
      /Admin privileges required/i,
    );

    await asRole('authenticated', ADMIN_ID, async () => {
      await db.query(`select public.admin_set_user_suspension($1, true, 'spam')`, [USER_B]);
    });

    await expectSqlRejects(
      'authenticated',
      USER_B,
      `insert into public.bookmarks (user_id, repository_id) values ($1, $2)`,
      [USER_B, REPO_1],
      /row-level security/i,
    );
    await expectSqlRejects(
      'authenticated',
      USER_B,
      `select public.save_user_interests(array['go'], true)`,
      [],
      /Suspended accounts/i,
    );
  });
});
