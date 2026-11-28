-- 0001_initial_schema.sql
-- Core PostgreSQL schema for Committer

create extension if not exists "pgcrypto";

-- Profiles: public developer profile synced from GitHub OAuth
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  github_id bigint unique,
  github_username text not null unique,
  display_name text,
  avatar_url text,
  bio text,
  preferred_technologies text[] not null default '{}',
  onboarding_completed boolean not null default false,
  role text not null default 'user' check (role in ('user', 'admin')),
  is_suspended boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Server-only encrypted GitHub OAuth tokens (never accessible from client)
create table if not exists public.github_oauth_tokens (
  user_id uuid primary key references auth.users (id) on delete cascade,
  encrypted_token text not null,
  scopes text[] not null default '{}',
  github_login text,
  updated_at timestamptz not null default now()
);

-- Repositories: canonical GitHub repositories submitted to Committer
create table if not exists public.repositories (
  id uuid primary key default gen_random_uuid(),
  github_repository_id bigint not null unique,
  owner text not null,
  name text not null,
  full_name text generated always as (owner || '/' || name) stored,
  description text,
  editorial_summary text,
  github_url text not null,
  website_url text,
  primary_language text,
  topics text[] not null default '{}',
  star_count integer not null default 0 check (star_count >= 0),
  fork_count integer not null default 0 check (fork_count >= 0),
  watcher_count integer not null default 0 check (watcher_count >= 0),
  license_name text,
  default_branch text not null default 'main',
  readme_content text,
  readme_images text[] not null default '{}',
  preview_image text,
  feature_highlights text[] not null default '{}',
  install_commands text[] not null default '{}',
  code_snippet text,
  is_fork boolean not null default false,
  fork_ahead_by integer,
  is_archived boolean not null default false,
  last_commit_at timestamptz,
  github_created_at timestamptz,
  quality_score integer not null default 0 check (quality_score >= 0 and quality_score <= 100),
  quality_breakdown jsonb not null default '{}'::jsonb,
  moderation_status text not null default 'pending' check (moderation_status in ('approved', 'flagged', 'pending', 'rejected')),
  moderation_reason text,
  github_etag text,
  submitted_by uuid references public.profiles (id) on delete set null,
  submitted_at timestamptz not null default now(),
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search_vector tsvector generated always as (
    setweight(to_tsvector('english', coalesce(owner, '') || ' ' || coalesce(name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(primary_language, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(editorial_summary, '') || ' ' || coalesce(description, '')), 'C')
  ) stored,
  constraint repositories_owner_name_unique unique (owner, name)
);

-- Historical snapshots for recent star growth calculation (Trending feed)
create table if not exists public.repository_star_snapshots (
  id uuid primary key default gen_random_uuid(),
  repository_id uuid not null references public.repositories (id) on delete cascade,
  star_count integer not null check (star_count >= 0),
  captured_at timestamptz not null default now()
);

-- Personal bookmarks ("My Stack")
create table if not exists public.bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  repository_id uuid not null references public.repositories (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint bookmarks_user_repo_unique unique (user_id, repository_id)
);

-- Platform-initiated GitHub stars (synchronized only after GitHub API confirms)
create table if not exists public.repository_stars (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  repository_id uuid not null references public.repositories (id) on delete cascade,
  starred_at timestamptz not null default now(),
  constraint repository_stars_user_repo_unique unique (user_id, repository_id)
);

-- Weighted interaction stream for recommendation engine and engagement metrics
create table if not exists public.user_interactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  repository_id uuid not null references public.repositories (id) on delete cascade,
  interaction_type text not null check (
    interaction_type in (
      'star',
      'unstar',
      'save',
      'unsave',
      'readme_open',
      'demo_open',
      'clone_copy',
      'view_dwell',
      'hide',
      'not_interested',
      'skip'
    )
  ),
  weight numeric(5, 2) not null default 0 check (weight >= -10 and weight <= 10),
  created_at timestamptz not null default now()
);

-- Learned + explicit topic/language preference affinities per user
create table if not exists public.user_preferences (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('topic', 'language')),
  tag text not null,
  affinity_score numeric(6, 2) not null default 0 check (affinity_score >= -8 and affinity_score <= 20),
  updated_at timestamptz not null default now(),
  constraint user_preferences_unique unique (user_id, kind, tag)
);

-- Submission log tracking creator submissions and status changes
create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  repository_id uuid not null references public.repositories (id) on delete cascade,
  status text not null default 'pending' check (status in ('approved', 'flagged', 'pending', 'rejected')),
  notes text,
  submitted_at timestamptz not null default now()
);

-- Administrative moderation audit log
create table if not exists public.moderation_logs (
  id uuid primary key default gen_random_uuid(),
  administrator_id uuid not null references public.profiles (id) on delete restrict,
  repository_id uuid references public.repositories (id) on delete set null,
  target_user_id uuid references public.profiles (id) on delete set null,
  action text not null check (action in ('approve', 'reject', 'flag', 'remove_spam', 'suspend_user', 'unsuspend_user')),
  reason text,
  created_at timestamptz not null default now()
);

-- Sliding-window rate limit buckets (service_role only)
create table if not exists public.api_rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  request_count integer not null default 0
);

-- Indexes for fast feeds, search, bookmarks, and recommendation queries
create index if not exists idx_repositories_status_submitted on public.repositories (moderation_status, submitted_at desc);
create index if not exists idx_repositories_status_stars on public.repositories (moderation_status, star_count);
create index if not exists idx_repositories_language on public.repositories (primary_language);
create index if not exists idx_repositories_topics_gin on public.repositories using gin (topics);
create index if not exists idx_repositories_search_gin on public.repositories using gin (search_vector);
create index if not exists idx_repositories_last_commit on public.repositories (last_commit_at desc);
create index if not exists idx_repositories_submitted_by on public.repositories (submitted_by);

create index if not exists idx_snapshots_repo_time on public.repository_star_snapshots (repository_id, captured_at desc);
create index if not exists idx_bookmarks_user_created on public.bookmarks (user_id, created_at desc);
create index if not exists idx_repo_stars_user_repo on public.repository_stars (user_id, repository_id);
create index if not exists idx_interactions_user_repo on public.user_interactions (user_id, repository_id, interaction_type);
create index if not exists idx_interactions_repo_time on public.user_interactions (repository_id, created_at desc);
create index if not exists idx_preferences_user on public.user_preferences (user_id, kind, affinity_score desc);
create index if not exists idx_submissions_user on public.submissions (user_id, submitted_at desc);
create index if not exists idx_moderation_logs_created on public.moderation_logs (created_at desc);

-- Updated_at trigger helper
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists trg_repositories_updated_at on public.repositories;
create trigger trg_repositories_updated_at
  before update on public.repositories
  for each row execute function public.set_updated_at();
