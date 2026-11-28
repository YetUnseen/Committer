# Committer

**Committer** is a **public-first GitHub discovery platform** built to help engineers discover open source projects immediately, explore READMEs inline, organize tools in their personal stack, and give independent maintainers meaningful exposure—with zero mandatory login walls.

## Core Capabilities

- **Zero-Auth Public Discovery**: Open `/` or `/discover` immediately to browse `For You`, `Fresh` (`<100` stars), and `Trending` repositories populated via Supabase's multi-slice GitHub ingestion pipeline or live GitHub REST endpoints.
- **Anonymous Personalization**: `For You` adapts locally in real time to opened READMEs, saved repositories, inline language/topic selections, dismissals, and exposure pacing—without requiring an account.
- **Instant `Cmd+K` Command Palette, Search & Public Creator Profiles**: Search across keywords, `@owner`, languages, `#topics`, star bounds, and commit activity, or open `/u/:username` to inspect any public creator's repositories without OAuth.
- **Local & Synced My Stack Toolbox**: Save repositories, organize custom collections, check upstream GitHub status, import/export JSON stacks, export Markdown, and optionally sync local items when connecting GitHub.
- **Optional GitHub OAuth & Automated Ingestion**: Connect GitHub with explicit permission explanations only when starring on GitHub (`public_repo`), claiming/submitting a maintained project, or viewing private Creator Analytics. Background Edge Functions (`ingest-repositories`, `sync-repositories`) discover and refresh repositories across diverse languages, topics, and star tiers using ETags and rate-limit awareness.
- **Hardened Security**: Allowlisted CORS, atomic PostgreSQL rate limiting, AES-256-GCM encrypted GitHub tokens, SSRF URL validation, sanitized markdown, and strict RLS across all tables.

## Documentation

- [Production Deployment Checklist](./DEPLOYMENT.md)
- [Installation Guide](./INSTALLATION.md)
- [Environment Configuration](./ENVIRONMENT.md)
- [System Architecture](./ARCHITECTURE.md)
- [Database Schema & RLS](./DATABASE.md)

## Quick Start

```bash
npm install
npm run dev
```

*(Optionally copy `.env.example` to `.env.local` and configure Supabase to enable automated DB ingestion, GitHub OAuth starring, maintainer submissions, and cloud sync.)*
