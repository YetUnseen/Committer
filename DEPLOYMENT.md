# Committer — First Production Deployment Runbook

> **Security Rule:** Never expose `SUPABASE_SERVICE_ROLE_KEY`, `GITHUB_CLIENT_SECRET`, `GITHUB_TOKEN_ENCRYPTION_KEY`, `SYNC_CRON_SECRET`, or `GITHUB_APP_FALLBACK_TOKEN` in client-side `VITE_*` environment variables, browser storage, or Git commits.

Each step below is labeled **[MANUAL]** (requires your dashboard interaction or credentials) or **[CLI / SQL TEMPLATE]** (safe command or SQL template using `<YOUR_*>` placeholders).

---

## 0. Pre-Flight: Commit & Push Repository to GitHub [MANUAL + CLI]

Vercel builds from your remote Git repository (`https://github.com/YetUnseen/Committer`). Before starting:

1. Verify `npm run typecheck && npm test -- --run && npm run build` passes cleanly locally.
2. Confirm no `.env` / `.env.local` files exist in tracked changes (`git status`) — `.gitignore` ignores `.env*`, `*.local`, `*.tsbuildinfo`, and `dist/`.
3. Commit and push the application to your GitHub repository:
   ```bash
   git status
   git add -A
   git commit -m "Prepare Committer public-first production release"
   git push -u origin main
   ```

---

## 1. Create Supabase Project [MANUAL]

1. Sign in to **Supabase Dashboard** and click **New Project**.
2. Choose your organization, project name (`committer-prod`), a strong generated **Database Password** (store it in your password manager—not in repo files), and the region closest to your primary users.
3. Wait for project provisioning to complete, then record from **Project Settings → API / General**:
   - **Project Reference ID**: `<YOUR_SUPABASE_PROJECT_REF>`
   - **Project URL**: `https://<YOUR_SUPABASE_PROJECT_REF>.supabase.co`
   - **Anon / Publishable Key**: `<YOUR_SUPABASE_ANON_KEY>` *(safe for frontend `VITE_SUPABASE_ANON_KEY`)*
   - **Service Role Key**: needed only by Supabase Edge Runtime automatically (never copy into `VITE_*`).

---

## 2. Apply Migrations `0001` Through `0005` in Exact Order [CLI or MANUAL SQL]

Migrations depend sequentially on tables, helper functions, and RPC signatures introduced in prior files and **must** run in exact order:
1. `supabase/migrations/0001_initial_schema.sql` (schema, enums/checks, indexes, `search_vector` trigger, `handle_new_user` trigger)
2. `supabase/migrations/0002_rls_and_policies.sql` (RLS enablement, public/user/admin policies, privilege-escalation trigger)
3. `supabase/migrations/0003_functions_and_feed.sql` (core RPCs & search facets)
4. `supabase/migrations/0004_product_transformation.sql` (collections, exposures, `check_rate_limit`, hardened RPCs & privilege revocations)
5. `supabase/migrations/0005_public_first_ingestion.sql` (`open_issues_count`, `owner_avatar_url`, `ingestion_source`, `ingestion_runs` lock-down, updated `anon`-callable discovery/search/related RPCs)

### Option A — Supabase CLI (Recommended) [CLI]
```bash
supabase login
supabase link --project-ref <YOUR_SUPABASE_PROJECT_REF>
supabase db push
```

### Option B — Supabase Dashboard SQL Editor [MANUAL]
Open **Supabase Dashboard → SQL Editor** and run each file's full contents one by one from `0001` through `0005`.

### Verify Migrations & Security Grants [SQL TEMPLATE]
Run this read-only verification query in **SQL Editor**:
```sql
-- 1. Confirm all 14 public tables exist and have RLS enabled
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
order by tablename;

-- 2. Confirm sensitive tables have ZERO privileges for anon or authenticated
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('github_oauth_tokens', 'api_rate_limits', 'ingestion_runs')
  and grantee in ('public', 'anon', 'authenticated');
-- Expected: 0 rows returned!
```

---

## 3. Deploy All Required Edge Functions [CLI]

Committer ships **7** Edge Functions (`supabase/functions/`):
- `ingest-repositories` *(public catalog ingestion across rotating GitHub search slices)*
- `sync-repositories` *(ETag metadata refresh, 404/451 flagging, star snapshots)*
- `github-auth-sync` *(optional OAuth token encryption, status, and upstream revocation)*
- `github-user-repos` *(optional maintainer repository listing)*
- `github-preview-repo` *(optional submission preflight & quality check)*
- `submit-repository` *(optional verified maintainer submission/claim)*
- `github-star` *(optional authenticated GitHub starring)*

Deploy all 7 functions (`supabase/config.toml` sets `verify_jwt = false` so CORS preflights, `SYNC_CRON_SECRET` cron calls, and internal `auth.getUser()` verification work cleanly):

```bash
supabase functions deploy ingest-repositories --no-verify-jwt
supabase functions deploy sync-repositories --no-verify-jwt
supabase functions deploy github-auth-sync --no-verify-jwt
supabase functions deploy github-user-repos --no-verify-jwt
supabase functions deploy github-preview-repo --no-verify-jwt
supabase functions deploy submit-repository --no-verify-jwt
supabase functions deploy github-star --no-verify-jwt

supabase functions list
```

---

## 4. Configure Required Environment Variables & Secrets [CLI + MANUAL]

> See [ENVIRONMENT.md](./ENVIRONMENT.md) for the complete reference table.

### 4a. Generate Server Secrets Locally [CLI]
Run locally and store outputs only in your password manager / CLI session (never commit them):
```bash
openssl rand -hex 24   # Copy output as <SYNC_CRON_SECRET>
openssl rand -hex 32   # Copy output as <GITHUB_TOKEN_ENCRYPTION_KEY> (needed if enabling OAuth)
```

### 4b. Create Optional Public-Only GitHub PAT for Background Ingestion [MANUAL]
Without `GITHUB_APP_FALLBACK_TOKEN`, background `ingest-repositories` and `sync-repositories` share GitHub's strict unauthenticated IP quota (10 search/min, 60 core/hr).
- Recommended: in GitHub (**Settings → Developer settings → Personal access tokens → Fine-grained tokens**), create a token with **Public Repositories (read-only)** access and **zero account/private permissions** (`<GITHUB_APP_FALLBACK_TOKEN>`).

### 4c. Set Core Supabase Edge Function Secrets [CLI]
*(Replace `<YOUR_PRODUCTION_DOMAIN>` with your Vercel URL first, e.g. `committer.vercel.app`, then update again after attaching a custom domain in Section 8.)*

```bash
supabase secrets set \
  SITE_URL=https://<YOUR_PRODUCTION_DOMAIN> \
  ALLOWED_ORIGINS=https://<YOUR_PRODUCTION_DOMAIN> \
  SYNC_CRON_SECRET=<SYNC_CRON_SECRET> \
  GITHUB_APP_FALLBACK_TOKEN=<OPTIONAL_PUBLIC_READONLY_GITHUB_PAT>
```

Verify secrets are registered (values stay masked):
```bash
supabase secrets list
```

---

## 5. Configure GitHub OAuth as an Optional Feature [MANUAL + CLI]

Committer's core discovery, search, README viewer, `/u/:username` creator profiles, and local **My Stack** work **without** GitHub OAuth. Complete this section to activate optional account-dependent actions (GitHub starring via `public_repo`, claiming/submitting repositories, creator analytics, and cloud stack sync).

1. **[MANUAL — GitHub]**: Open **GitHub → Settings → Developer settings → OAuth Apps → New OAuth App**:
   - **Application name**: `Committer`
   - **Homepage URL**: `https://<YOUR_PRODUCTION_DOMAIN>`
   - **Authorization callback URL**: `https://<YOUR_SUPABASE_PROJECT_REF>.supabase.co/auth/v1/callback`
   - Generate a **Client Secret** and note both `<YOUR_GITHUB_CLIENT_ID>` and `<YOUR_GITHUB_CLIENT_SECRET>`.
2. **[MANUAL — Supabase Dashboard]**: Open **Authentication → Providers → GitHub**:
   - Toggle **GitHub Enabled** ON.
   - Paste `<YOUR_GITHUB_CLIENT_ID>` and `<YOUR_GITHUB_CLIENT_SECRET>`.
   - Save.
3. **[MANUAL — Supabase Dashboard]**: Open **Authentication → URL Configuration**:
   - Set **Site URL**: `https://<YOUR_PRODUCTION_DOMAIN>`
   - Add **Redirect URLs**:
     - `https://<YOUR_PRODUCTION_DOMAIN>/auth/callback`
4. **[CLI — Supabase Secrets]**: Set OAuth encryption & revocation secrets:
   ```bash
   supabase secrets set \
     GITHUB_TOKEN_ENCRYPTION_KEY=<GITHUB_TOKEN_ENCRYPTION_KEY> \
     GITHUB_CLIENT_ID=<YOUR_GITHUB_CLIENT_ID> \
     GITHUB_CLIENT_SECRET=<YOUR_GITHUB_CLIENT_SECRET>
   ```
   *(If you decide to postpone OAuth at launch, skip Section 5 entirely—the UI automatically keeps browsing/Stack public and explains in modals that OAuth is not yet enabled on the instance.)*

---

## 6. Configure Scheduled Repository Ingestion (`pg_cron` + `pg_net`) [MANUAL SQL + CLI]

Store `<SYNC_CRON_SECRET>` in Supabase **Vault** rather than plaintext inside `cron.job` definitions.

1. **[MANUAL — Supabase Dashboard]**: Go to **Database → Extensions** and enable:
   - `pg_cron`
   - `pg_net`
   - `supabase_vault`
2. **[SQL TEMPLATE — SQL Editor]**: Store your Edge Function base URL and `SYNC_CRON_SECRET` in Vault (run once):
   ```sql
   select vault.create_secret(
     'https://<YOUR_SUPABASE_PROJECT_REF>.supabase.co',
     'committer_project_url'
   );
   select vault.create_secret(
     '<SYNC_CRON_SECRET>',
     'committer_sync_cron_secret'
   );
   ```
3. **[SQL TEMPLATE — SQL Editor]**: Schedule rotating multi-slice ingestion (every 2 hours) and ETag sync + star snapshots (every 6 hours):
   ```sql
   select cron.schedule(
     'committer-ingest-repositories',
     '0 */2 * * *',
     $$
     select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'committer_project_url') || '/functions/v1/ingest-repositories',
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'committer_sync_cron_secret')
       ),
       body := '{"slice_count": 2}'::jsonb
     );
     $$
   );

   select cron.schedule(
     'committer-sync-repositories',
     '0 */6 * * *',
     $$
     select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'committer_project_url') || '/functions/v1/sync-repositories',
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'committer_sync_cron_secret')
       ),
       body := '{}'::jsonb
     );
     $$
   );
   ```
4. **[CLI — Seed Initial Catalog Immediately]**: Run `ingest-repositories` manually 2–3 times right after deployment so Supabase starts populated across diverse languages and `<100`-star Fresh slices before public traffic arrives:
   ```bash
   curl -sS -X POST \
     "https://<YOUR_SUPABASE_PROJECT_REF>.supabase.co/functions/v1/ingest-repositories" \
     -H "Content-Type: application/json" \
     -H "Authorization: Bearer <SYNC_CRON_SECRET>" \
     -d '{"slice_count": 3}'
   ```
5. **[SQL TEMPLATE — Verify Cron & Ingestion Logs]**:
   ```sql
   select slice_key, fetched_count, upserted_count, skipped_count, rate_remaining, status, ran_at
   from public.ingestion_runs
   order by ran_at desc
   limit 15;

   select jobname, schedule, active from cron.job;
   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 10;
   ```

---

## 7. Vercel Deployment & Production Environment Variables [MANUAL]

1. Sign in to **Vercel Dashboard → Add New → Project** and import `YetUnseen/Committer` from GitHub.
2. Confirm build settings (matching [vercel.json](./vercel.json)):
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Under **Environment Variables**, add ONLY public `VITE_*` variables for **Production** *(and optionally Preview)*:
   - `VITE_SUPABASE_URL` = `https://<YOUR_SUPABASE_PROJECT_REF>.supabase.co`
   - `VITE_SUPABASE_ANON_KEY` = `<YOUR_SUPABASE_ANON_KEY>`
   - `VITE_APP_URL` = `https://<YOUR_PRODUCTION_DOMAIN>`
4. Click **Deploy** and verify the build exits cleanly and generates `dist/sw.js` and `dist/manifest.webmanifest`.

---

## 8. Production Domain & CORS Configuration [MANUAL + CLI]

`_shared/cors.ts` rejects any browser request whose `Origin` is not in `ALLOWED_ORIGINS` or `SITE_URL` (`403 ORIGIN_FORBIDDEN`). Origin matching is exact (scheme + hostname + optional port, **no trailing slash**).

1. **[MANUAL — Vercel]**: Under **Project → Settings → Domains**, attach `<YOUR_PRODUCTION_DOMAIN>` (and `www.<YOUR_PRODUCTION_DOMAIN>` if used, redirecting one to the canonical domain) and wait for SSL/TLS provisioning.
2. **[CLI — Update Edge Function CORS Allowlist]**: Include every origin users can load the app from (and do **not** set `ALLOW_LOCALHOST_CORS=true` in production):
   ```bash
   supabase secrets set \
     SITE_URL=https://<YOUR_PRODUCTION_DOMAIN> \
     ALLOWED_ORIGINS=https://<YOUR_PRODUCTION_DOMAIN>
   ```
   *(If you serve Vercel preview deployments or both apex + `www`, list comma-separated origins without spaces or trailing slashes, e.g. `https://committer.dev,https://www.committer.dev`.)*
3. **[MANUAL — Supabase Dashboard]**: Update **Authentication → URL Configuration**:
   - **Site URL**: `https://<YOUR_PRODUCTION_DOMAIN>`
   - **Redirect URLs**: ensure `https://<YOUR_PRODUCTION_DOMAIN>/auth/callback` is listed (remove `http://localhost:5173/auth/callback` if strictly production-only).
4. **[MANUAL — GitHub OAuth App]**: Update **Homepage URL** to `https://<YOUR_PRODUCTION_DOMAIN>` (keep Callback URL as `https://<YOUR_SUPABASE_PROJECT_REF>.supabase.co/auth/v1/callback`).
5. **[MANUAL — Vercel]**: Update `VITE_APP_URL=https://<YOUR_PRODUCTION_DOMAIN>` and trigger a **Redeploy** so the static bundle embeds the canonical domain.

---

## 9. Post-Deployment Smoke Tests [CLI + MANUAL BROWSER]

### 9a. Security & Infrastructure Curl Checks [CLI]
```bash
# 1. Confirm unauthenticated cron trigger is rejected (expect HTTP 403)
curl -i -sS -X POST "https://<YOUR_SUPABASE_PROJECT_REF>.supabase.co/functions/v1/ingest-repositories"

# 2. Confirm unrecognized browser Origin is rejected by CORS guard (expect HTTP 403 ORIGIN_FORBIDDEN)
curl -i -sS -X OPTIONS "https://<YOUR_SUPABASE_PROJECT_REF>.supabase.co/functions/v1/github-auth-sync" \
  -H "Origin: https://untrusted-example.invalid"

# 3. Confirm PWA files & security headers on production domain (expect HTTP 200 & CSP)
curl -I -sS "https://<YOUR_PRODUCTION_DOMAIN>/"
curl -I -sS "https://<YOUR_PRODUCTION_DOMAIN>/manifest.webmanifest"
curl -I -sS "https://<YOUR_PRODUCTION_DOMAIN>/sw.js"
```

### 9b. Clean Anonymous Incognito Browser Verification [MANUAL]
Open `https://<YOUR_PRODUCTION_DOMAIN>` in a fresh Incognito/Private window (zero cookies/storage):
1. `/` loads live repositories immediately with zero login wall and zero console errors.
2. `/discover` loads `For You`, `Fresh` (`<100` stars), and `Trending` tabs; **Personalize** chip selection updates recommendations cleanly.
3. Clicking **README** opens rendered markdown from GitHub/Supabase.
4. Saving a repo via **Stack**, visiting `/stack`, creating a collection, and refreshing the page preserves both the saved repo and collection.
5. `/search` and `/u/<owner>` public creator profile return live repositories without OAuth.
6. Clicking **Star** opens the **Authorize GitHub Starring** modal explaining `public_repo` scope without faking star counts or silently redirecting.

### 9c. Optional GitHub OAuth & Admin Role Promotion [MANUAL + SQL]
1. Sign in once via **Connect GitHub** -> verify `/auth/callback` lands cleanly on `/discover`.
2. Promote your initial administrator account in **Supabase SQL Editor**:
   ```sql
   update public.profiles
   set role = 'admin'
   where github_username = '<YOUR_GITHUB_HANDLE>';
   ```
3. Verify `/admin`, `/submit`, `/creator`, and GitHub starring (`public_repo` scope upgrade) operate end-to-end.

---

## 10. Rollback & Recovery Procedures

### A. Frontend Rollback (Instant)
- **Vercel Dashboard → Deployments**: Select the previous known-good deployment and click **Instant Rollback**. No database changes are required.

### B. Edge Function Rollback
- Check out the last working Git commit locally and redeploy the affected function(s):
  ```bash
  git checkout <LAST_GOOD_COMMIT_SHA> -- supabase/functions/
  supabase functions deploy <function-name> --no-verify-jwt
  ```

### C. Pause Scheduled Ingestion / Sync Immediately
Run in **Supabase SQL Editor**:
```sql
select cron.unschedule('committer-ingest-repositories');
select cron.unschedule('committer-sync-repositories');
```

### D. Secret Compromise / Emergency Key Rotation
- **`SYNC_CRON_SECRET` rotated**: Generate a new secret (`openssl rand -hex 24`), run `supabase secrets set SYNC_CRON_SECRET=<NEW_SECRET>`, and update Vault in SQL Editor (`select vault.update_secret((select id from vault.secrets where name = 'committer_sync_cron_secret'), '<NEW_SECRET>');`).
- **`GITHUB_TOKEN_ENCRYPTION_KEY` rotated**: Existing rows in `public.github_oauth_tokens` cannot be decrypted under a new key. Clear stored OAuth tokens so users cleanly re-authorize on next GitHub action:
  ```sql
  truncate table public.github_oauth_tokens;
  ```
- **`GITHUB_CLIENT_SECRET` or `GITHUB_APP_FALLBACK_TOKEN` leaked**: Revoke/regenerate immediately in **GitHub Developer Settings** and run `supabase secrets set` with the replacement secret.

### E. Quarantine Badly Ingested Repositories (Non-Destructive DB Recovery)
Instead of dropping tables, hide an erroneous ingestion batch immediately using `moderation_status`:
```sql
update public.repositories
set moderation_status = 'flagged',
    moderation_reason = 'Quarantined after ingestion review'
where ingestion_source = 'github_ingest'
  and submitted_at >= '<INCIDENT_START_ISO_TIMESTAMP>';
```
For full point-in-time recovery, restore from **Supabase Dashboard → Database → Backups** (daily backups / PITR on Pro plans) before re-enabling `pg_cron` schedules.
