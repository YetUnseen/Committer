# Database Schema & Security

Committer uses PostgreSQL via Supabase with migrations `0001` through `0005` located in `supabase/migrations/`.

## Tables

| Table | Purpose | RLS Policy Summary |
| --- | --- | --- |
| `profiles` | Developer identity, GitHub metadata, `preferred_technologies`, `role`, `is_suspended` | Public read; users update only own row (privileged columns protected by trigger) |
| `github_oauth_tokens` | AES-256-GCM encrypted GitHub access tokens & granted scopes | RLS enabled, **zero client access** (`service_role` only) |
| `repositories` | Canonical GitHub repos, `open_issues_count`, `owner_avatar_url`, `ingestion_source`, archetype, README content, quality score, `search_vector` | Public read for `approved`; submitter/admin can read pending/flagged |
| `repository_star_snapshots` | Time-series star snapshots for Trending & Creator sparklines | Public read for approved repositories |
| `ingestion_runs` | Multi-slice automated GitHub ingestion audit, rate-limit tracking, & slice rotation history | RLS enabled, **zero client access** (`service_role` only) |
| `bookmarks` | User's synced **My Stack** saved repositories, `collection_id`, `availability_status` | Users read/insert/update/delete only own rows (blocked if suspended) |
| `stack_collections` | Custom **My Stack** collections per user | Users manage only own collections (blocked if suspended) |
| `repository_exposures` | Feed impression tracking (`impression_count`, `last_seen_at`) | Users read/upsert only own exposures (blocked if suspended) |
| `repository_stars` | Synchronized record of platform-initiated GitHub stars | Users read own stars; writes performed by `github-star` Edge Function |
| `user_interactions` | Weighted signal log (`star`, `save`, `readme_open`, `demo_open`, `clone_copy`, `view_dwell`, `hide`, `not_interested`, `skip`) | Users read own interactions; mutations restricted to `record_user_interaction` RPC |
| `user_preferences` | Learned + onboarding tag/language affinity clamped to `[-8, 20]` | Users read own preferences; mutations restricted to RPCs |
| `submissions` | Submission audit trail & moderation status history | Users read own submissions; admins read all |
| `moderation_logs` | Administrator moderation & account suspension audit trail | Readable only by verified admins (`public.is_admin()`) |
| `api_rate_limits` | Sliding-window Edge Function rate limit counters | RLS enabled, **zero client access** (`service_role` only) |

## RPC Functions

- `get_discovery_feed(p_tab, p_limit, p_offset, p_exclude_ids, p_language)` (executable by `anon` & `authenticated`)
- `search_repositories(...)` (executable by `anon` & `authenticated`, supports `p_owner`)
- `get_search_facets()` (executable by `anon` & `authenticated`)
- `get_related_repositories(p_repository_id, p_limit)` (executable by `anon` & `authenticated`)
- `save_user_interests(p_technologies, p_mark_onboarding_complete)` (`authenticated`)
- `record_user_interaction(p_repository_id, p_interaction_type)` (`authenticated`)
- `record_feed_impressions(p_repository_ids)` (`authenticated`)
- `get_creator_dashboard()` (`authenticated`, returns separated GitHub metrics vs Committer platform analytics)
- `check_rate_limit(p_key, p_max_requests, p_window_seconds)` (`service_role` only)
- `admin_moderate_repository(p_repository_id, p_action, p_reason)` (`authenticated` admin check)
- `admin_set_user_suspension(p_target_user_id, p_suspend, p_reason)` (`authenticated` admin check)
