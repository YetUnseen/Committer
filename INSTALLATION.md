# Installation & Local Development Guide

> For complete first-time production deployment instructions (Supabase, Vercel, CORS, `pg_cron`, smoke tests, and rollback), see [DEPLOYMENT.md](./DEPLOYMENT.md).

## Prerequisites

- **Node.js** `>= 20` and **npm** `>= 10`
- **Supabase** project + Supabase CLI (optional for pure public GitHub browsing; required for ingested PostgreSQL catalog, submissions, creator analytics, and GitHub starring)
- **GitHub OAuth App** (optional; only required when enabling account-dependent GitHub starring, submissions, and cloud sync)

## 1. Install Frontend Dependencies & Run Immediately (Zero-Auth Public Mode)

Committer works out of the box against GitHub's public REST API without any backend credentials:

```bash
npm install
npm run dev
```

## 2. Optional: Connect a Supabase Backend Locally

```bash
cp .env.example .env.local
# Edit .env.local with VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, and VITE_APP_URL=http://localhost:5173
```

Apply all five SQL migrations in exact numerical order (`supabase db push` or via Supabase SQL Editor):

1. `supabase/migrations/0001_initial_schema.sql`
2. `supabase/migrations/0002_rls_and_policies.sql`
3. `supabase/migrations/0003_functions_and_feed.sql`
4. `supabase/migrations/0004_product_transformation.sql`
5. `supabase/migrations/0005_public_first_ingestion.sql`

Configure Edge Function secrets and deploy all seven functions (`--no-verify-jwt` matches `supabase/config.toml` so internal auth/cron checks and CORS preflights run properly):

```bash
openssl rand -hex 24   # -> SYNC_CRON_SECRET
openssl rand -hex 32   # -> GITHUB_TOKEN_ENCRYPTION_KEY (if enabling OAuth)

supabase secrets set \
  SITE_URL=http://localhost:5173 \
  SYNC_CRON_SECRET=<SYNC_CRON_SECRET>

supabase functions deploy github-auth-sync --no-verify-jwt
supabase functions deploy github-user-repos --no-verify-jwt
supabase functions deploy github-preview-repo --no-verify-jwt
supabase functions deploy submit-repository --no-verify-jwt
supabase functions deploy github-star --no-verify-jwt
supabase functions deploy sync-repositories --no-verify-jwt
supabase functions deploy ingest-repositories --no-verify-jwt
```

## 3. Optional: Enable GitHub OAuth Locally

1. In **GitHub → Settings → Developer settings → OAuth Apps → New OAuth App**, set Homepage URL to `http://localhost:5173` and Authorization callback URL to `https://<YOUR_PROJECT_REF>.supabase.co/auth/v1/callback`.
2. Enable the **GitHub** provider in **Supabase Dashboard → Authentication → Providers → GitHub** with the Client ID and Client Secret, and add `http://localhost:5173/auth/callback` under **Authentication → URL Configuration → Redirect URLs**.
3. Add `GITHUB_TOKEN_ENCRYPTION_KEY`, `GITHUB_CLIENT_ID`, and `GITHUB_CLIENT_SECRET` via `supabase secrets set`.

## 4. Verification Commands

```bash
npm run typecheck
npm test -- --run
npm run build
```
