# System Architecture

## Overview

Committer is a **public-first GitHub discovery platform** built across three layers:

1. **Public Frontend & Adaptive Local Personalization (`src/`)**: React 19, TypeScript, Vite, Tailwind CSS v4, TanStack Query v5, React Router v7, and `vite-plugin-pwa`. Visitors immediately browse, search, read READMEs, inspect public creator profiles (`/u/:username`), and curate **My Stack** collections (`localStorage`) with zero authentication walls.
   - `src/lib/public-github.ts`: Official GitHub REST API (`/search/repositories`, `/repos/{owner}/{name}`, `/users/{username}`, `/users/{username}/repos`) and `raw.githubusercontent.com` README client with TTL + `ETag` (`If-None-Match` -> `304`) caching and `429` rate-limit handling.
   - `src/lib/repository-provider.ts`: Unified catalog read layer serving indexed Supabase records when populated and falling back seamlessly to live public GitHub discovery.
   - `src/lib/anonymous-telemetry.ts`: Local affinity tracking (opened repos, saved stack, explored languages/topics, exposure counts, and dismissals) driving adaptive `For You` ranking without login.
   - `src/lib/local-stack.ts`: Local My Stack persistence, custom collections, Zod-validated JSON import/export, and optional one-click migration to Supabase upon GitHub sign-in.
2. **PostgreSQL + Row Level Security (`supabase/migrations/0001`–`0005`)**: Relational storage, GIN full-text indexing, time-decayed affinity & stack-similarity scoring, exposure tracking, ingestion run tracking (`ingestion_runs`), feed ranking RPCs, creator analytics, and strict RLS policies.
3. **Supabase Edge Functions (`supabase/functions/`)**: Privileged server boundary with origin-allowlisted CORS, atomic database rate limiting (`check_rate_limit`), multi-slice automated GitHub repository ingestion (`ingest-repositories`), ETag-based metadata & snapshot sync (`sync-repositories`), encrypted GitHub token storage, maintainer ownership verification (`can_manage`), and GitHub starring (`github-star`).

## Optional Authentication Boundary

- Reading feeds (`For You`, `Fresh`, `Trending`), searching repositories, viewing repo details & READMEs, visiting `/u/:username` creator profiles, and managing **My Stack** require **no OAuth**.
- Connecting GitHub is triggered only explicitly via `ConnectGitHubModal` / `ScopeUpgradeModal` when the user chooses an account-dependent action (starring on GitHub with minimal `public_repo` scope, submitting/claiming maintainer listings, viewing private creator analytics, or syncing their local stack to cloud).

## Key Security Boundaries

- **Allowlisted CORS (`_shared/cors.ts`)**: Rejects unrecognized browser `Origin` headers with `403 ORIGIN_FORBIDDEN` and sets `Vary: Origin`.
- **Atomic Rate Limiting (`check_rate_limit`)**: Single-statement `INSERT ... ON CONFLICT DO UPDATE` RPC restricted exclusively to `service_role`.
- **Repository Ownership Verification**: `submit-repository` verifies the caller owns or holds `admin`/`maintain`/`push` permissions on the GitHub repository before publishing or updating (while allowing verified maintainers to claim previously ingested listings).
- **SSRF Protection (`validatePublicHttpUrl`)**: Rejects `localhost`, `.local`, `.internal`, credentials in URLs, and private/link-local IP ranges (`127.0.0.1`, `10.x`, `169.254.x`, `192.168.x`, `172.16-31.x`).
- **Server-Side Token Isolation & Revocation**: `github_oauth_tokens`, `api_rate_limits`, and `ingestion_runs` revoke all privileges from `public`, `anon`, and `authenticated`.
- **Sanitized Markdown Rendering**: `ReadmeRenderer` uses `remark-gfm` + `rehype-sanitize` (no `rehype-raw`) + `rehype-highlight`, resolves relative images safely (blocking `..` traversal), preserves `#anchor` jumps, and resolves relative repo docs to `/blob/`.
