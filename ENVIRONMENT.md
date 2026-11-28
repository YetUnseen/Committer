# Environment Variables

All secrets must live outside Git (`.env.local` locally, Vercel Environment Variables for frontend builds, and `supabase secrets set` for Edge Functions). **Never place privileged keys (`SUPABASE_SERVICE_ROLE_KEY`, `GITHUB_CLIENT_SECRET`, `GITHUB_TOKEN_ENCRYPTION_KEY`, `SYNC_CRON_SECRET`, or `GITHUB_APP_FALLBACK_TOKEN`) in client-side `VITE_*` variables.**

> Note: Public-first discovery, search, README rendering, `/u/:username` creator profiles, and local **My Stack** collections also work with zero `.env` variables configured (falling back directly to public GitHub REST endpoints). Configuring Supabase unlocks the ingested PostgreSQL catalog, full-text search RPCs, scheduled ingestion, and optional GitHub OAuth features.

---

## 1. Frontend Build-Time Variables (`.env.local` / Vercel)

| Variable | Required | Scope | Description |
| --- | --- | --- | --- |
| `VITE_SUPABASE_URL` | For Supabase catalog & OAuth | Public | Your Supabase project URL (`https://<YOUR_PROJECT_REF>.supabase.co`). Kept empty/placeholder (`your-project-ref`) disables Supabase cleanly. |
| `VITE_SUPABASE_ANON_KEY` | For Supabase catalog & OAuth | Public | Supabase `anon` / publishable public key (safe for browser use with RLS enabled). |
| `VITE_APP_URL` | Recommended in Production | Public | Canonical frontend origin used as the base URL for OAuth redirects (e.g. `https://<YOUR_PRODUCTION_DOMAIN>`). |

---

## 2. Auto-Provided Supabase Edge Runtime Variables

Supabase automatically injects these into every deployed Edge Function—do **not** manually upload them via `supabase secrets set`:

| Variable | Provider | Description |
| --- | --- | --- |
| `SUPABASE_URL` | Supabase Runtime | Project REST URL used inside Edge Functions |
| `SUPABASE_ANON_KEY` | Supabase Runtime | Public anon key used by `getAuthenticatedUser()` to validate caller JWTs |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase Runtime | Privileged service key used strictly server-side (`getServiceClient()`) |

---

## 3. Core Production Edge Function Secrets (`supabase secrets set`)

| Secret | Required | Used By | Description |
| --- | --- | --- | --- |
| `SITE_URL` | Yes (Prod) | `_shared/cors.ts` | Primary frontend origin (`https://<YOUR_PRODUCTION_DOMAIN>`, no trailing slash). Added to the CORS allowlist. |
| `ALLOWED_ORIGINS` | Yes (Prod) | `_shared/cors.ts` | Comma-separated exact production browser origins (e.g. `https://<YOUR_PRODUCTION_DOMAIN>,https://www.<YOUR_PRODUCTION_DOMAIN>`). When non-empty and `ALLOW_LOCALHOST_CORS` is unset, `localhost` origins are blocked in production. |
| `SYNC_CRON_SECRET` | Yes (for `pg_cron`) | `ingest-repositories`, `sync-repositories` | High-entropy random Bearer token (`openssl rand -hex 24`) authorizing scheduled ingestion and metadata sync calls. |
| `GITHUB_APP_FALLBACK_TOKEN` | Recommended | `ingest-repositories`, `sync-repositories`, `github-preview-repo`, `submit-repository` | Server-side public-only GitHub PAT raising GitHub REST rate limits from 60 req/hr (10 search/min) to 5,000 req/hr (30 search/min). Never returned to clients. |

---

## 4. Optional GitHub OAuth Edge Function Secrets (`supabase secrets set`)

Required **only** if you enable optional GitHub OAuth sign-in (GitHub starring with `public_repo`, maintainer repository submissions, creator analytics, and cloud stack sync):

| Secret | Required for OAuth | Used By | Description |
| --- | --- | --- | --- |
| `GITHUB_TOKEN_ENCRYPTION_KEY` | Yes | `_shared/crypto.ts` | 64-char hex key (`openssl rand -hex 32`) used for AES-256-GCM encryption of user OAuth tokens stored in `public.github_oauth_tokens`. |
| `GITHUB_CLIENT_ID` | Recommended | `github-auth-sync` (`DELETE`) | GitHub OAuth App Client ID; enables upstream GitHub token revocation when users disconnect. |
| `GITHUB_CLIENT_SECRET` | Recommended | `github-auth-sync` (`DELETE`) | GitHub OAuth App Client Secret; paired with `GITHUB_CLIENT_ID` for upstream token revocation. |

---

## 5. Development / Preview Overrides

| Secret | Default | Description |
| --- | --- | --- |
| `ALLOW_LOCALHOST_CORS` | `false` (unset) | Set to `'true'` **only in non-production environments** if `ALLOWED_ORIGINS` is set and you still need `http://localhost:5173` or `http://127.0.0.1:5173` allowed. Leave unset in production. |
