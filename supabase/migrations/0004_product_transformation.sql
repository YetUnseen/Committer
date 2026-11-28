-- 0004_product_transformation.sql
-- Security hardening, exposure tracking, My Stack collections, Creator analytics,
-- atomic rate limiting, PL/pgSQL type safety, and strict function grants.

-- 1. Add archetype classification column on repositories
alter table public.repositories
  add column if not exists archetype text not null default 'dev_utility'
  check (archetype in ('cli', 'web_app', 'library', 'self_hosted', 'dev_utility'));

-- 2. Custom Collections for My Stack
create table if not exists public.stack_collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 48),
  color text not null default 'blue',
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  constraint stack_collections_user_name_unique unique (user_id, name)
);

alter table public.bookmarks
  add column if not exists collection_id uuid references public.stack_collections (id) on delete set null,
  add column if not exists notes text,
  add column if not exists availability_status text not null default 'available'
    check (availability_status in ('available', 'archived', 'unavailable')),
  add column if not exists last_checked_at timestamptz;

create index if not exists idx_stack_collections_user on public.stack_collections (user_id, sort_order, created_at);
create index if not exists idx_bookmarks_collection on public.bookmarks (user_id, collection_id);

-- 3. Exposure tracking to avoid repetitive feed recommendations
create table if not exists public.repository_exposures (
  user_id uuid not null references public.profiles (id) on delete cascade,
  repository_id uuid not null references public.repositories (id) on delete cascade,
  impression_count integer not null default 1 check (impression_count >= 1),
  last_seen_at timestamptz not null default now(),
  primary key (user_id, repository_id)
);

create index if not exists idx_exposures_user_last_seen on public.repository_exposures (user_id, last_seen_at desc);

-- 4. RLS for new tables + suspended-user hardening
alter table public.stack_collections enable row level security;
alter table public.repository_exposures enable row level security;

drop policy if exists "Users manage own stack collections" on public.stack_collections;
create policy "Users manage own stack collections"
  on public.stack_collections for all
  to authenticated
  using (auth.uid() = user_id and public.is_active_user())
  with check (auth.uid() = user_id and public.is_active_user());

drop policy if exists "Users insert own bookmarks" on public.bookmarks;
create policy "Users insert own bookmarks"
  on public.bookmarks for insert
  to authenticated
  with check (auth.uid() = user_id and public.is_active_user());

drop policy if exists "Users update own bookmarks" on public.bookmarks;
create policy "Users update own bookmarks"
  on public.bookmarks for update
  to authenticated
  using (auth.uid() = user_id and public.is_active_user())
  with check (auth.uid() = user_id and public.is_active_user());

drop policy if exists "Users read own exposures" on public.repository_exposures;
create policy "Users read own exposures"
  on public.repository_exposures for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users upsert own exposures" on public.repository_exposures;
create policy "Users upsert own exposures"
  on public.repository_exposures for all
  to authenticated
  using (auth.uid() = user_id and public.is_active_user())
  with check (auth.uid() = user_id and public.is_active_user());

-- Lock down direct client tampering on interactions & preferences even if 0002 was applied earlier
drop policy if exists "Users insert own interactions" on public.user_interactions;
drop policy if exists "Users manage own preferences" on public.user_preferences;

-- 5. Atomic sliding-window rate limiter RPC (service_role only, prevents TOCTOU race)
create or replace function public.check_rate_limit(
  p_key text,
  p_max_requests integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  insert into public.api_rate_limits (key, window_start, request_count)
  values (p_key, now(), 1)
  on conflict (key) do update
    set
      request_count = case
        when public.api_rate_limits.window_start < now() - make_interval(secs => p_window_seconds)
          then 1
        else public.api_rate_limits.request_count + 1
      end,
      window_start = case
        when public.api_rate_limits.window_start < now() - make_interval(secs => p_window_seconds)
          then now()
        else public.api_rate_limits.window_start
      end
  returning request_count into v_count;

  return v_count <= p_max_requests;
end;
$$;

-- 6. Harden save_user_interests and record_user_interaction against suspended users & unapproved repos
create or replace function public.save_user_interests(
  p_technologies text[],
  p_mark_onboarding_complete boolean default true
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_tag text;
  v_normalized text;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  if not public.is_active_user() then
    raise exception 'Suspended accounts cannot update preferences';
  end if;

  update public.profiles
  set
    preferred_technologies = coalesce(p_technologies, '{}'),
    onboarding_completed = case when p_mark_onboarding_complete then true else onboarding_completed end
  where id = v_user_id;

  if p_technologies is not null then
    foreach v_tag in array p_technologies loop
      v_normalized := lower(trim(v_tag));
      if v_normalized <> '' then
        insert into public.user_preferences (user_id, kind, tag, affinity_score, updated_at)
        values (v_user_id, 'topic', v_normalized, 4.0, now())
        on conflict (user_id, kind, tag) do update
          set affinity_score = greatest(public.user_preferences.affinity_score, 4.0),
              updated_at = now();

        if v_normalized in ('rust', 'python', 'javascript', 'typescript', 'go', 'c', 'c++', 'zig', 'elixir', 'swift', 'kotlin', 'java') then
          insert into public.user_preferences (user_id, kind, tag, affinity_score, updated_at)
          values (v_user_id, 'language', v_normalized, 4.5, now())
          on conflict (user_id, kind, tag) do update
            set affinity_score = greatest(public.user_preferences.affinity_score, 4.5),
                updated_at = now();
        end if;
      end if;
    end loop;
  end if;
end;
$$;

create or replace function public.record_user_interaction(
  p_repository_id uuid,
  p_interaction_type text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_weight numeric(5, 2);
  v_lang text;
  v_topics text[];
  v_topic text;
begin
  if v_user_id is null or not public.is_active_user() then
    return;
  end if;

  v_weight := case p_interaction_type
    when 'star' then 3.0
    when 'save' then 2.5
    when 'demo_open' then 2.0
    when 'readme_open' then 1.5
    when 'clone_copy' then 1.5
    when 'view_dwell' then 1.0
    when 'unstar' then -0.5
    when 'unsave' then -0.5
    when 'skip' then -0.5
    when 'not_interested' then -2.5
    when 'hide' then -3.0
    else null
  end;

  if v_weight is null then
    raise exception 'Unsupported interaction_type: %', p_interaction_type;
  end if;

  select lower(trim(primary_language)), topics
  into v_lang, v_topics
  from public.repositories
  where id = p_repository_id
    and moderation_status = 'approved';

  if not found then
    return;
  end if;

  if p_interaction_type in ('readme_open', 'demo_open', 'clone_copy', 'view_dwell') then
    if exists (
      select 1 from public.user_interactions
      where user_id = v_user_id
        and repository_id = p_repository_id
        and interaction_type = p_interaction_type
        and created_at > now() - interval '10 minutes'
    ) then
      return;
    end if;
  end if;

  insert into public.user_interactions (user_id, repository_id, interaction_type, weight)
  values (v_user_id, p_repository_id, p_interaction_type, v_weight);

  if v_lang is not null and v_lang <> '' then
    insert into public.user_preferences (user_id, kind, tag, affinity_score, updated_at)
    values (v_user_id, 'language', v_lang, greatest(-8, least(20, v_weight * 0.7)), now())
    on conflict (user_id, kind, tag) do update
      set affinity_score = greatest(
            -8.0,
            least(
              20.0,
              public.user_preferences.affinity_score * exp(-extract(epoch from (now() - public.user_preferences.updated_at)) / (30.0 * 86400.0))
              + (v_weight * 0.7)
            )
          ),
          updated_at = now();
  end if;

  if v_topics is not null then
    foreach v_topic in array v_topics loop
      v_topic := lower(trim(v_topic));
      if v_topic <> '' then
        insert into public.user_preferences (user_id, kind, tag, affinity_score, updated_at)
        values (v_user_id, 'topic', v_topic, greatest(-8, least(20, v_weight * 0.5)), now())
        on conflict (user_id, kind, tag) do update
          set affinity_score = greatest(
                -8.0,
                least(
                  20.0,
                  public.user_preferences.affinity_score * exp(-extract(epoch from (now() - public.user_preferences.updated_at)) / (30.0 * 86400.0))
                  + (v_weight * 0.5)
                )
              ),
              updated_at = now();
      end if;
    end loop;
  end if;
end;
$$;

-- 7. Batch impression recording RPC (approved repos only)
create or replace function public.record_feed_impressions(p_repository_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_repo_id uuid;
begin
  if v_user_id is null or not public.is_active_user() or p_repository_ids is null then
    return;
  end if;

  foreach v_repo_id in array p_repository_ids[1:25] loop
    if exists (select 1 from public.repositories r where r.id = v_repo_id and r.moderation_status = 'approved') then
      insert into public.repository_exposures (user_id, repository_id, impression_count, last_seen_at)
      values (v_user_id, v_repo_id, 1, now())
      on conflict (user_id, repository_id) do update
        set
          impression_count = case
            when public.repository_exposures.last_seen_at < now() - interval '6 hours'
              then public.repository_exposures.impression_count + 1
            else public.repository_exposures.impression_count
          end,
          last_seen_at = now();
    end if;
  end loop;
end;
$$;

-- 8. Lean list RPCs with strict numeric casts & #variable_conflict use_column
drop function if exists public.get_discovery_feed(text, integer, integer, uuid[]);
drop function if exists public.get_discovery_feed(text, integer, integer, uuid[], text);
create or replace function public.get_discovery_feed(
  p_tab text default 'for_you',
  p_limit integer default 12,
  p_offset integer default 0,
  p_exclude_ids uuid[] default '{}',
  p_language text default null
)
returns table (
  id uuid,
  github_repository_id bigint,
  owner text,
  name text,
  full_name text,
  description text,
  editorial_summary text,
  github_url text,
  website_url text,
  primary_language text,
  topics text[],
  star_count integer,
  fork_count integer,
  watcher_count integer,
  license_name text,
  default_branch text,
  has_readme boolean,
  readme_images text[],
  preview_image text,
  feature_highlights text[],
  install_commands text[],
  code_snippet text,
  archetype text,
  is_fork boolean,
  is_archived boolean,
  last_commit_at timestamptz,
  github_created_at timestamptz,
  quality_score integer,
  moderation_status text,
  submitted_by uuid,
  submitted_at timestamptz,
  last_synced_at timestamptz,
  submitter_username text,
  submitter_avatar_url text,
  is_bookmarked boolean,
  is_starred boolean,
  star_growth_7d integer,
  feed_reason text,
  rank_score numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_user_id uuid := auth.uid();
  v_fresh_quota integer;
  v_main_quota integer;
begin
  if p_tab = 'fresh' then
    return query
    select
      r.id, r.github_repository_id, r.owner, r.name, r.full_name,
      r.description, r.editorial_summary, r.github_url, r.website_url,
      r.primary_language, r.topics, r.star_count, r.fork_count, r.watcher_count,
      r.license_name, r.default_branch,
      (r.readme_content is not null and length(r.readme_content) > 0) as has_readme,
      r.readme_images, r.preview_image, r.feature_highlights, r.install_commands, r.code_snippet,
      r.archetype, r.is_fork, r.is_archived, r.last_commit_at, r.github_created_at,
      r.quality_score, r.moderation_status, r.submitted_by, r.submitted_at, r.last_synced_at,
      p.github_username as submitter_username,
      p.avatar_url as submitter_avatar_url,
      (v_user_id is not null and exists (select 1 from public.bookmarks b where b.user_id = v_user_id and b.repository_id = r.id)) as is_bookmarked,
      (v_user_id is not null and exists (select 1 from public.repository_stars rs where rs.user_id = v_user_id and rs.repository_id = r.id)) as is_starred,
      coalesce((
        select r.star_count - s.star_count
        from public.repository_star_snapshots s
        where s.repository_id = r.id and s.captured_at <= now() - interval '7 days'
        order by s.captured_at desc limit 1
      ), 0)::integer as star_growth_7d,
      'New and worth discovering (<100 stars)'::text as feed_reason,
      extract(epoch from r.submitted_at)::numeric as rank_score
    from public.repositories r
    left join public.profiles p on p.id = r.submitted_by
    where r.moderation_status = 'approved'
      and r.star_count < 100
      and (nullif(trim(coalesce(p_language, '')), '') is null or lower(coalesce(r.primary_language, '')) = lower(trim(p_language)))
      and not (r.id = any(coalesce(p_exclude_ids, '{}')))
      and (
        v_user_id is null
        or not exists (
          select 1 from public.user_interactions ui
          where ui.user_id = v_user_id and ui.repository_id = r.id and ui.interaction_type in ('hide', 'not_interested')
        )
      )
    order by r.submitted_at desc, r.quality_score desc
    limit greatest(1, least(p_limit, 50))
    offset greatest(0, p_offset);
    return;
  end if;

  if p_tab = 'trending' then
    return query
    with metrics as (
      select
        r.id,
        coalesce((
          select r.star_count - s.star_count
          from public.repository_star_snapshots s
          where s.repository_id = r.id and s.captured_at <= now() - interval '7 days'
          order by s.captured_at desc limit 1
        ), 0)::integer as star_growth_7d,
        coalesce((
          select sum(greatest(ui.weight, 0))
          from public.user_interactions ui
          where ui.repository_id = r.id and ui.created_at > now() - interval '7 days'
        ), 0)::numeric as engagement_7d,
        greatest(1.0, extract(epoch from (now() - r.submitted_at)) / 86400.0)::double precision as age_days
      from public.repositories r
      where r.moderation_status = 'approved'
        and (nullif(trim(coalesce(p_language, '')), '') is null or lower(coalesce(r.primary_language, '')) = lower(trim(p_language)))
    )
    select
      r.id, r.github_repository_id, r.owner, r.name, r.full_name,
      r.description, r.editorial_summary, r.github_url, r.website_url,
      r.primary_language, r.topics, r.star_count, r.fork_count, r.watcher_count,
      r.license_name, r.default_branch,
      (r.readme_content is not null and length(r.readme_content) > 0) as has_readme,
      r.readme_images, r.preview_image, r.feature_highlights, r.install_commands, r.code_snippet,
      r.archetype, r.is_fork, r.is_archived, r.last_commit_at, r.github_created_at,
      r.quality_score, r.moderation_status, r.submitted_by, r.submitted_at, r.last_synced_at,
      p.github_username as submitter_username,
      p.avatar_url as submitter_avatar_url,
      (v_user_id is not null and exists (select 1 from public.bookmarks b where b.user_id = v_user_id and b.repository_id = r.id)) as is_bookmarked,
      (v_user_id is not null and exists (select 1 from public.repository_stars rs where rs.user_id = v_user_id and rs.repository_id = r.id)) as is_starred,
      m.star_growth_7d,
      case
        when m.star_growth_7d > 0 then 'Recently gaining traction'
        when m.engagement_7d > 0 and array_length(r.topics, 1) > 0 then 'Popular in ' || r.topics[1]
        when m.engagement_7d > 0 then 'Active developer engagement'
        else 'Recent high-quality release'
      end as feed_reason,
      ((
        (least(greatest(m.star_growth_7d, 0), 500) * 1.8)
        + (m.engagement_7d * 3.0)
        + (r.quality_score * 0.25)
      ) / power(m.age_days + 2.0, 0.65))::numeric as rank_score
    from public.repositories r
    join metrics m on m.id = r.id
    left join public.profiles p on p.id = r.submitted_by
    where r.moderation_status = 'approved'
      and not (r.id = any(coalesce(p_exclude_ids, '{}')))
      and (
        v_user_id is null
        or not exists (
          select 1 from public.user_interactions ui
          where ui.user_id = v_user_id and ui.repository_id = r.id and ui.interaction_type in ('hide', 'not_interested')
        )
      )
    order by rank_score desc, r.submitted_at desc
    limit greatest(1, least(p_limit, 50))
    offset greatest(0, p_offset);
    return;
  end if;

  -- Personalized 'for_you' with stack similarity, exposure decay, category diversity & 20% Fresh exploration
  v_fresh_quota := greatest(1, round(greatest(1, least(p_limit, 50)) * 0.20)::integer);
  v_main_quota := greatest(1, least(p_limit, 50)) - v_fresh_quota;

  return query
  with stack_tags as (
    select
      array_agg(distinct lower(sr.primary_language)) filter (where sr.primary_language is not null) as langs,
      array_agg(distinct lower(t)) filter (where t is not null) as topics
    from public.bookmarks b
    join public.repositories sr on sr.id = b.repository_id
    left join lateral unnest(sr.topics) as t on true
    where b.user_id = v_user_id
  ),
  scored as (
    select
      r.*,
      p.github_username as submitter_username,
      p.avatar_url as submitter_avatar_url,
      coalesce((
        select up.affinity_score * exp(-extract(epoch from (now() - up.updated_at)) / (30.0 * 86400.0))
        from public.user_preferences up
        where up.user_id = v_user_id and up.kind = 'language' and up.tag = lower(coalesce(r.primary_language, ''))
      ), 0)::double precision as lang_affinity,
      (
        select up.tag
        from public.user_preferences up
        where up.user_id = v_user_id and up.kind = 'topic'
          and up.tag = any(array(select lower(t) from unnest(r.topics) as t))
        order by up.affinity_score desc limit 1
      ) as top_matched_topic,
      coalesce((
        select sum(up.affinity_score * exp(-extract(epoch from (now() - up.updated_at)) / (30.0 * 86400.0)))
        from public.user_preferences up
        where up.user_id = v_user_id and up.kind = 'topic'
          and up.tag = any(array(select lower(t) from unnest(r.topics) as t))
      ), 0)::double precision as topic_affinity,
      (
        case
          when v_user_id is not null and exists (select 1 from stack_tags st where lower(coalesce(r.primary_language, '')) = any(coalesce(st.langs, '{}')))
            then 3.2
          else 0.0
        end
        + case
          when v_user_id is not null and exists (
            select 1 from stack_tags st, unnest(r.topics) rt where lower(rt) = any(coalesce(st.topics, '{}'))
          ) then 2.8
          else 0.0
        end
      )::double precision as stack_similarity,
      coalesce((
        select r.star_count - s.star_count
        from public.repository_star_snapshots s
        where s.repository_id = r.id and s.captured_at <= now() - interval '7 days'
        order by s.captured_at desc limit 1
      ), 0)::integer as star_growth_7d,
      coalesce((
        select sum(greatest(ui.weight, 0))
        from public.user_interactions ui
        where ui.repository_id = r.id and ui.created_at > now() - interval '14 days'
      ), 0)::double precision as recent_engagement,
      coalesce((
        select least(re.impression_count, 5) * 3.5
        from public.repository_exposures re
        where re.user_id = v_user_id and re.repository_id = r.id
      ), 0)::double precision as exposure_penalty,
      greatest(0.0, 15.0 * exp(-greatest(0.0, extract(epoch from (now() - r.submitted_at))) / (21.0 * 86400.0)))::double precision as freshness_score,
      ((abs(hashtext(r.id::text || coalesce(v_user_id::text, 'anon') || to_char(now(), 'YYYY-MM-DD'))) % 100) / 15.0)::double precision as diversity_boost
    from public.repositories r
    left join public.profiles p on p.id = r.submitted_by
    where r.moderation_status = 'approved'
      and (nullif(trim(coalesce(p_language, '')), '') is null or lower(coalesce(r.primary_language, '')) = lower(trim(p_language)))
      and not (r.id = any(coalesce(p_exclude_ids, '{}')))
      and (
        v_user_id is null
        or not exists (
          select 1 from public.user_interactions ui
          where ui.user_id = v_user_id and ui.repository_id = r.id and ui.interaction_type in ('hide', 'not_interested')
        )
      )
  ),
  ranked as (
    select
      s.*,
      (
        (s.lang_affinity * 2.2)
        + (s.topic_affinity * 1.4)
        + s.stack_similarity
        + s.freshness_score
        + (s.quality_score * 0.35)
        + least(greatest(s.star_growth_7d, 0), 200) * 0.12
        + least(s.recent_engagement, 25.0) * 0.8
        + s.diversity_boost
        - s.exposure_penalty
      )::double precision as raw_score
    from scored s
  ),
  diversified as (
    select
      rk.*,
      (rk.raw_score - (greatest(0, row_number() over (partition by coalesce(rk.primary_language, 'Other') order by rk.raw_score desc) - 1) * 2.5))::numeric as computed_score
    from ranked rk
  ),
  main_slice as (
    select
      d.*,
      row_number() over (order by d.computed_score desc, d.submitted_at desc) as rn,
      case
        when d.stack_similarity >= 4.0 then 'Similar to projects in your stack'
        when d.lang_affinity >= 2.0 and d.primary_language is not null then 'Because you explore ' || d.primary_language
        when d.topic_affinity >= 1.5 and d.top_matched_topic is not null then 'Because you follow #' || d.top_matched_topic
        when d.star_growth_7d >= 10 then 'Recently gaining traction'
        when d.recent_engagement >= 5 and array_length(d.topics, 1) > 0 then 'Popular in ' || d.topics[1]
        when d.star_count < 100 then 'New and worth discovering'
        else 'High quality open source release'
      end as reason_text
    from diversified d
    order by d.computed_score desc, d.submitted_at desc
    limit v_main_quota
    offset greatest(0, floor(p_offset * 0.8)::integer)
  ),
  fresh_slice as (
    select
      d.*,
      row_number() over (order by d.submitted_at desc, d.quality_score desc) as rn,
      'New and worth discovering (<100 stars)'::text as reason_text
    from diversified d
    where d.star_count < 100
      and not exists (select 1 from main_slice ms where ms.id = d.id)
    order by d.submitted_at desc, d.quality_score desc
    limit v_fresh_quota
    offset greatest(0, floor(p_offset * 0.2)::integer)
  ),
  combined as (
    select ms.*, (ms.rn * 5 - 4)::integer as slot_order from main_slice ms
    union all
    select fs.*, (fs.rn * 5)::integer as slot_order from fresh_slice fs
  )
  select
    c.id, c.github_repository_id, c.owner, c.name, c.full_name,
    c.description, c.editorial_summary, c.github_url, c.website_url,
    c.primary_language, c.topics, c.star_count, c.fork_count, c.watcher_count,
    c.license_name, c.default_branch,
    (c.readme_content is not null and length(c.readme_content) > 0) as has_readme,
    c.readme_images, c.preview_image, c.feature_highlights, c.install_commands, c.code_snippet,
    c.archetype, c.is_fork, c.is_archived, c.last_commit_at, c.github_created_at,
    c.quality_score, c.moderation_status, c.submitted_by, c.submitted_at, c.last_synced_at,
    c.submitter_username, c.submitter_avatar_url,
    (v_user_id is not null and exists (select 1 from public.bookmarks b where b.user_id = v_user_id and b.repository_id = c.id)) as is_bookmarked,
    (v_user_id is not null and exists (select 1 from public.repository_stars rs where rs.user_id = v_user_id and rs.repository_id = c.id)) as is_starred,
    c.star_growth_7d,
    c.reason_text as feed_reason,
    c.computed_score::numeric as rank_score
  from combined c
  order by c.slot_order asc, c.computed_score desc;
end;
$$;

-- 9. Lean search_repositories with optional p_owner filter and integer total_count
drop function if exists public.search_repositories(text, text, text, integer, integer, integer, integer, boolean, text, text, integer, integer);
drop function if exists public.search_repositories(text, text, text, text, integer, integer, integer, integer, boolean, text, text, integer, integer);
create or replace function public.search_repositories(
  p_query text default null,
  p_language text default null,
  p_topic text default null,
  p_owner text default null,
  p_min_stars integer default null,
  p_max_stars integer default null,
  p_submitted_within_days integer default null,
  p_updated_within_days integer default null,
  p_has_demo boolean default null,
  p_activity_level text default null,
  p_sort text default 'relevance',
  p_limit integer default 20,
  p_offset integer default 0
)
returns table (
  id uuid,
  github_repository_id bigint,
  owner text,
  name text,
  full_name text,
  description text,
  editorial_summary text,
  github_url text,
  website_url text,
  primary_language text,
  topics text[],
  star_count integer,
  fork_count integer,
  watcher_count integer,
  license_name text,
  default_branch text,
  has_readme boolean,
  readme_images text[],
  preview_image text,
  feature_highlights text[],
  install_commands text[],
  code_snippet text,
  archetype text,
  is_fork boolean,
  is_archived boolean,
  last_commit_at timestamptz,
  github_created_at timestamptz,
  quality_score integer,
  moderation_status text,
  submitted_by uuid,
  submitted_at timestamptz,
  last_synced_at timestamptz,
  submitter_username text,
  submitter_avatar_url text,
  is_bookmarked boolean,
  is_starred boolean,
  total_count integer
)
language sql
stable
security definer
set search_path = public
as $$
  with filtered as (
    select
      r.*,
      p.github_username as submitter_username,
      p.avatar_url as submitter_avatar_url,
      case
        when nullif(trim(coalesce(p_query, '')), '') is not null then
          ts_rank(r.search_vector, websearch_to_tsquery('english', trim(p_query)))
          + case when r.full_name ilike '%' || trim(p_query) || '%' then 1.5 else 0 end
          + case when exists (select 1 from unnest(r.topics) t where t ilike '%' || trim(p_query) || '%') then 0.8 else 0 end
        else 0
      end as relevance_score
    from public.repositories r
    left join public.profiles p on p.id = r.submitted_by
    where r.moderation_status = 'approved'
      and (
        nullif(trim(coalesce(p_query, '')), '') is null
        or r.search_vector @@ websearch_to_tsquery('english', trim(p_query))
        or r.full_name ilike '%' || trim(p_query) || '%'
        or r.description ilike '%' || trim(p_query) || '%'
        or coalesce(r.primary_language, '') ilike '%' || trim(p_query) || '%'
        or exists (select 1 from unnest(r.topics) t where t ilike '%' || trim(p_query) || '%')
      )
      and (nullif(trim(coalesce(p_language, '')), '') is null or lower(coalesce(r.primary_language, '')) = lower(trim(p_language)))
      and (nullif(trim(coalesce(p_topic, '')), '') is null or exists (select 1 from unnest(r.topics) t where lower(t) = lower(trim(p_topic))))
      and (nullif(trim(coalesce(p_owner, '')), '') is null or lower(r.owner) = lower(trim(p_owner)))
      and (p_min_stars is null or r.star_count >= p_min_stars)
      and (p_max_stars is null or r.star_count <= p_max_stars)
      and (p_submitted_within_days is null or r.submitted_at >= now() - make_interval(days => p_submitted_within_days))
      and (p_updated_within_days is null or r.last_commit_at >= now() - make_interval(days => p_updated_within_days))
      and (p_has_demo is not true or (r.website_url is not null and trim(r.website_url) <> ''))
      and (
        nullif(trim(coalesce(p_activity_level, '')), '') is null
        or (p_activity_level = 'active_week' and r.last_commit_at >= now() - interval '7 days')
        or (p_activity_level = 'active_month' and r.last_commit_at >= now() - interval '30 days')
        or (p_activity_level = 'active_quarter' and r.last_commit_at >= now() - interval '90 days')
      )
  )
  select
    f.id, f.github_repository_id, f.owner, f.name, f.full_name,
    f.description, f.editorial_summary, f.github_url, f.website_url,
    f.primary_language, f.topics, f.star_count, f.fork_count, f.watcher_count,
    f.license_name, f.default_branch,
    (f.readme_content is not null and length(f.readme_content) > 0) as has_readme,
    f.readme_images, f.preview_image, f.feature_highlights, f.install_commands, f.code_snippet,
    f.archetype, f.is_fork, f.is_archived, f.last_commit_at, f.github_created_at,
    f.quality_score, f.moderation_status, f.submitted_by, f.submitted_at, f.last_synced_at,
    f.submitter_username, f.submitter_avatar_url,
    (auth.uid() is not null and exists (select 1 from public.bookmarks b where b.user_id = auth.uid() and b.repository_id = f.id)) as is_bookmarked,
    (auth.uid() is not null and exists (select 1 from public.repository_stars rs where rs.user_id = auth.uid() and rs.repository_id = f.id)) as is_starred,
    (count(*) over ())::integer as total_count
  from filtered f
  order by
    case when p_sort = 'stars' then f.star_count end desc nulls last,
    case when p_sort = 'newest' then extract(epoch from f.submitted_at) end desc nulls last,
    case when p_sort = 'updated' then extract(epoch from f.last_commit_at) end desc nulls last,
    case when p_sort = 'quality' then f.quality_score end desc nulls last,
    f.relevance_score desc,
    f.quality_score desc,
    f.submitted_at desc
  limit greatest(1, least(p_limit, 50))
  offset greatest(0, p_offset);
$$;

-- 10. Lean get_related_repositories
drop function if exists public.get_related_repositories(uuid, integer);
create or replace function public.get_related_repositories(
  p_repository_id uuid,
  p_limit integer default 4
)
returns table (
  id uuid,
  github_repository_id bigint,
  owner text,
  name text,
  full_name text,
  description text,
  editorial_summary text,
  github_url text,
  website_url text,
  primary_language text,
  topics text[],
  star_count integer,
  fork_count integer,
  watcher_count integer,
  license_name text,
  default_branch text,
  has_readme boolean,
  readme_images text[],
  preview_image text,
  feature_highlights text[],
  install_commands text[],
  code_snippet text,
  archetype text,
  is_fork boolean,
  is_archived boolean,
  last_commit_at timestamptz,
  github_created_at timestamptz,
  quality_score integer,
  moderation_status text,
  submitted_by uuid,
  submitted_at timestamptz,
  last_synced_at timestamptz,
  submitter_username text,
  submitter_avatar_url text,
  is_bookmarked boolean,
  is_starred boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with target as (
    select primary_language, topics from public.repositories where id = p_repository_id
  )
  select
    r.id, r.github_repository_id, r.owner, r.name, r.full_name,
    r.description, r.editorial_summary, r.github_url, r.website_url,
    r.primary_language, r.topics, r.star_count, r.fork_count, r.watcher_count,
    r.license_name, r.default_branch,
    (r.readme_content is not null and length(r.readme_content) > 0) as has_readme,
    r.readme_images, r.preview_image, r.feature_highlights, r.install_commands, r.code_snippet,
    r.archetype, r.is_fork, r.is_archived, r.last_commit_at, r.github_created_at,
    r.quality_score, r.moderation_status, r.submitted_by, r.submitted_at, r.last_synced_at,
    p.github_username as submitter_username, p.avatar_url as submitter_avatar_url,
    (auth.uid() is not null and exists (select 1 from public.bookmarks b where b.user_id = auth.uid() and b.repository_id = r.id)) as is_bookmarked,
    (auth.uid() is not null and exists (select 1 from public.repository_stars rs where rs.user_id = auth.uid() and rs.repository_id = r.id)) as is_starred
  from public.repositories r
  cross join target t
  left join public.profiles p on p.id = r.submitted_by
  where r.id <> p_repository_id and r.moderation_status = 'approved'
  order by
    (case when lower(coalesce(r.primary_language, '')) = lower(coalesce(t.primary_language, '')) then 3 else 0 end)
    + coalesce((select count(*) from unnest(r.topics) rt where rt = any(t.topics)), 0) * 2
    + (r.quality_score / 40.0) desc,
    r.submitted_at desc
  limit greatest(1, least(p_limit, 12));
$$;

-- 11. Search facets RPC for instant search suggestions
create or replace function public.get_search_facets()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'languages', coalesce((
      select jsonb_agg(jsonb_build_object('name', primary_language, 'count', cnt))
      from (
        select primary_language, count(*)::integer as cnt
        from public.repositories
        where moderation_status = 'approved' and primary_language is not null
        group by primary_language
        order by cnt desc
        limit 16
      ) l
    ), '[]'::jsonb),
    'topics', coalesce((
      select jsonb_agg(jsonb_build_object('name', topic, 'count', cnt))
      from (
        select lower(t) as topic, count(*)::integer as cnt
        from public.repositories r, unnest(r.topics) as t
        where r.moderation_status = 'approved'
        group by lower(t)
        order by cnt desc
        limit 24
      ) tp
    ), '[]'::jsonb)
  );
$$;

-- 12. Creator Analytics Dashboard RPC (clearly separates GitHub metrics vs Committer platform analytics)
create or replace function public.get_creator_dashboard()
returns table (
  repository_id uuid,
  owner text,
  name text,
  full_name text,
  primary_language text,
  moderation_status text,
  moderation_reason text,
  quality_score integer,
  submitted_at timestamptz,
  last_synced_at timestamptz,
  github_star_count integer,
  github_fork_count integer,
  github_watcher_count integer,
  star_snapshots jsonb,
  platform_impressions integer,
  platform_readme_opens integer,
  platform_stack_saves integer,
  platform_demo_opens integer,
  platform_clone_copies integer,
  platform_stars integer,
  platform_engagement_7d integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;

  return query
  select
    r.id as repository_id,
    r.owner,
    r.name,
    r.full_name,
    r.primary_language,
    r.moderation_status,
    r.moderation_reason,
    r.quality_score,
    r.submitted_at,
    r.last_synced_at,
    r.star_count as github_star_count,
    r.fork_count as github_fork_count,
    r.watcher_count as github_watcher_count,
    coalesce((
      select jsonb_agg(jsonb_build_object('star_count', s.star_count, 'captured_at', s.captured_at) order by s.captured_at asc)
      from (
        select ss.star_count, ss.captured_at
        from public.repository_star_snapshots ss
        where ss.repository_id = r.id
        order by ss.captured_at desc
        limit 14
      ) s
    ), '[]'::jsonb) as star_snapshots,
    coalesce((
      select sum(re.impression_count)::integer
      from public.repository_exposures re
      where re.repository_id = r.id
    ), 0) as platform_impressions,
    coalesce((
      select count(*)::integer
      from public.user_interactions ui
      where ui.repository_id = r.id and ui.interaction_type = 'readme_open'
    ), 0) as platform_readme_opens,
    coalesce((
      select count(*)::integer
      from public.bookmarks b
      where b.repository_id = r.id
    ), 0) as platform_stack_saves,
    coalesce((
      select count(*)::integer
      from public.user_interactions ui
      where ui.repository_id = r.id and ui.interaction_type = 'demo_open'
    ), 0) as platform_demo_opens,
    coalesce((
      select count(*)::integer
      from public.user_interactions ui
      where ui.repository_id = r.id and ui.interaction_type = 'clone_copy'
    ), 0) as platform_clone_copies,
    coalesce((
      select count(*)::integer
      from public.repository_stars rs
      where rs.repository_id = r.id
    ), 0) as platform_stars,
    coalesce((
      select count(*)::integer
      from public.user_interactions ui
      where ui.repository_id = r.id
        and ui.weight > 0
        and ui.created_at > now() - interval '7 days'
    ), 0) as platform_engagement_7d
  from public.repositories r
  where r.submitted_by = v_user_id
  order by r.submitted_at desc;
end;
$$;

-- 13. Explicit Function & Table Privilege Matrix (principle of least privilege)
revoke all on table public.github_oauth_tokens from public, anon, authenticated;
revoke all on table public.api_rate_limits from public, anon, authenticated;
grant all on table public.github_oauth_tokens, public.api_rate_limits to service_role;

revoke all on function public.check_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;

revoke all on function public.get_discovery_feed(text, integer, integer, uuid[], text) from public;
grant execute on function public.get_discovery_feed(text, integer, integer, uuid[], text) to anon, authenticated, service_role;

revoke all on function public.search_repositories(text, text, text, text, integer, integer, integer, integer, boolean, text, text, integer, integer) from public;
grant execute on function public.search_repositories(text, text, text, text, integer, integer, integer, integer, boolean, text, text, integer, integer) to anon, authenticated, service_role;

revoke all on function public.get_related_repositories(uuid, integer) from public;
grant execute on function public.get_related_repositories(uuid, integer) to anon, authenticated, service_role;

revoke all on function public.get_search_facets() from public;
grant execute on function public.get_search_facets() to anon, authenticated, service_role;

revoke all on function public.save_user_interests(text[], boolean) from public, anon;
grant execute on function public.save_user_interests(text[], boolean) to authenticated, service_role;

revoke all on function public.record_user_interaction(uuid, text) from public, anon;
grant execute on function public.record_user_interaction(uuid, text) to authenticated, service_role;

revoke all on function public.record_feed_impressions(uuid[]) from public, anon;
grant execute on function public.record_feed_impressions(uuid[]) to authenticated, service_role;

revoke all on function public.get_creator_dashboard() from public, anon;
grant execute on function public.get_creator_dashboard() to authenticated, service_role;

revoke all on function public.admin_moderate_repository(uuid, text, text) from public, anon;
grant execute on function public.admin_moderate_repository(uuid, text, text) to authenticated, service_role;

revoke all on function public.admin_set_user_suspension(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_user_suspension(uuid, boolean, text) to authenticated, service_role;
