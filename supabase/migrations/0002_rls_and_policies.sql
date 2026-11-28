-- 0002_rls_and_policies.sql
-- Strict Row Level Security policies for all Committer tables

alter table public.profiles enable row level security;
alter table public.github_oauth_tokens enable row level security;
alter table public.repositories enable row level security;
alter table public.repository_star_snapshots enable row level security;
alter table public.bookmarks enable row level security;
alter table public.repository_stars enable row level security;
alter table public.user_interactions enable row level security;
alter table public.user_preferences enable row level security;
alter table public.submissions enable row level security;
alter table public.moderation_logs enable row level security;
alter table public.api_rate_limits enable row level security;

-- Helper: check if current authenticated user is active (not suspended)
create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and not exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.is_suspended = true
  );
$$;

-- Helper: check if current authenticated user is a verified, non-suspended admin
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and is_suspended = false
  );
$$;

-- Guard trigger so non-admins cannot elevate role or unsuspend themselves
create or replace function public.protect_profile_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Allow service_role or Postgres superuser migrations
  if current_setting('role', true) = 'service_role' or auth.uid() is null then
    return new;
  end if;

  if (new.role is distinct from old.role or new.is_suspended is distinct from old.is_suspended)
     and not public.is_admin() then
    raise exception 'Insufficient privileges to modify role or suspension state';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_protect_profile_privileged_columns on public.profiles;
create trigger trg_protect_profile_privileged_columns
  before update on public.profiles
  for each row execute function public.protect_profile_privileged_columns();

-- PROFILES
drop policy if exists "Public profiles are readable" on public.profiles;
create policy "Public profiles are readable"
  on public.profiles for select
  using (true);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id and public.is_active_user())
  with check (auth.uid() = id and public.is_active_user());

-- GITHUB OAUTH TOKENS & API RATE LIMITS: zero client access (service_role only)
revoke all on table public.github_oauth_tokens from public, anon, authenticated;
revoke all on table public.api_rate_limits from public, anon, authenticated;
grant all on table public.github_oauth_tokens, public.api_rate_limits to service_role;

-- REPOSITORIES
drop policy if exists "Approved repositories are publicly readable" on public.repositories;
create policy "Approved repositories are publicly readable"
  on public.repositories for select
  using (
    moderation_status = 'approved'
    or submitted_by = auth.uid()
    or public.is_admin()
  );

-- Direct client inserts/updates on repositories are blocked;
-- submissions and metadata syncs go through Edge Functions with quality gates.
drop policy if exists "Admins can update repositories" on public.repositories;
create policy "Admins can update repositories"
  on public.repositories for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- REPOSITORY STAR SNAPSHOTS
drop policy if exists "Star snapshots readable for approved repos" on public.repository_star_snapshots;
create policy "Star snapshots readable for approved repos"
  on public.repository_star_snapshots for select
  using (
    exists (
      select 1 from public.repositories r
      where r.id = repository_id
        and (r.moderation_status = 'approved' or r.submitted_by = auth.uid() or public.is_admin())
    )
  );

-- BOOKMARKS (My Stack)
drop policy if exists "Users read own bookmarks" on public.bookmarks;
create policy "Users read own bookmarks"
  on public.bookmarks for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users insert own bookmarks" on public.bookmarks;
create policy "Users insert own bookmarks"
  on public.bookmarks for insert
  to authenticated
  with check (auth.uid() = user_id and public.is_active_user());

drop policy if exists "Users delete own bookmarks" on public.bookmarks;
create policy "Users delete own bookmarks"
  on public.bookmarks for delete
  to authenticated
  using (auth.uid() = user_id and public.is_active_user());

-- REPOSITORY STARS (written only by github-star Edge Function after GitHub confirms)
drop policy if exists "Users read own repository stars" on public.repository_stars;
create policy "Users read own repository stars"
  on public.repository_stars for select
  to authenticated
  using (auth.uid() = user_id);

-- USER INTERACTIONS (writes go exclusively through record_user_interaction RPC)
drop policy if exists "Users read own interactions" on public.user_interactions;
create policy "Users read own interactions"
  on public.user_interactions for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users insert own interactions" on public.user_interactions;

drop policy if exists "Users delete own hide interactions" on public.user_interactions;
create policy "Users delete own hide interactions"
  on public.user_interactions for delete
  to authenticated
  using (auth.uid() = user_id and public.is_active_user() and interaction_type in ('hide', 'not_interested'));

-- USER PREFERENCES (writes go exclusively through save_user_interests & record_user_interaction RPCs)
drop policy if exists "Users read own preferences" on public.user_preferences;
create policy "Users read own preferences"
  on public.user_preferences for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users manage own preferences" on public.user_preferences;

-- SUBMISSIONS
drop policy if exists "Users read own submissions or admin" on public.submissions;
create policy "Users read own submissions or admin"
  on public.submissions for select
  to authenticated
  using (auth.uid() = user_id or public.is_admin());

-- MODERATION LOGS
drop policy if exists "Admins read moderation logs" on public.moderation_logs;
create policy "Admins read moderation logs"
  on public.moderation_logs for select
  to authenticated
  using (public.is_admin());
