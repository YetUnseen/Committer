-- 0005_public_first_ingestion.sql
-- Public-first GitHub discovery & ingestion pipeline schema updates:
-- - Track open_issues_count, owner_avatar_url, ingestion_source, ingestion_query on repositories
-- - Track periodic multi-slice ingestion runs & rate limits in public.ingestion_runs
-- - Update get_discovery_feed, search_repositories, and get_related_repositories RPCs

-- 1. Extend repositories metadata for ingested public GitHub discovery
alter table public.repositories
  add column if not exists open_issues_count integer not null default 0 check (open_issues_count >= 0),
  add column if not exists owner_avatar_url text,
  add column if not exists ingestion_source text not null default 'github_ingest'
    check (ingestion_source in ('github_ingest', 'submission')),
  add column if not exists ingestion_query text;

create index if not exists idx_repositories_ingestion_source_synced
  on public.repositories (ingestion_source, last_synced_at asc);

-- 2. Ingestion run tracking table (server/service_role only)
create table if not exists public.ingestion_runs (
  id uuid primary key default gen_random_uuid(),
  slice_key text not null,
  query text not null,
  fetched_count integer not null default 0 check (fetched_count >= 0),
  upserted_count integer not null default 0 check (upserted_count >= 0),
  skipped_count integer not null default 0 check (skipped_count >= 0),
  rate_remaining integer,
  status text not null check (status in ('completed', 'rate_limited', 'failed')),
  error_message text,
  ran_at timestamptz not null default now()
);

create index if not exists idx_ingestion_runs_slice_ran_at
  on public.ingestion_runs (slice_key, ran_at desc);

alter table public.ingestion_runs enable row level security;

revoke all on table public.ingestion_runs from public, anon, authenticated;
grant all on table public.ingestion_runs to service_role;

-- 3. Update get_discovery_feed RPC to return open_issues_count, owner_avatar_url, ingestion_source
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
  owner_avatar_url text,
  description text,
  editorial_summary text,
  github_url text,
  website_url text,
  primary_language text,
  topics text[],
  star_count integer,
  fork_count integer,
  watcher_count integer,
  open_issues_count integer,
  license_name text,
  default_branch text,
  has_readme boolean,
  readme_images text[],
  preview_image text,
  feature_highlights text[],
  install_commands text[],
  code_snippet text,
  archetype text,
  ingestion_source text,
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
      coalesce(r.owner_avatar_url, 'https://github.com/' || r.owner || '.png?size=64') as owner_avatar_url,
      r.description, r.editorial_summary, r.github_url, r.website_url,
      r.primary_language, r.topics, r.star_count, r.fork_count, r.watcher_count, r.open_issues_count,
      r.license_name, r.default_branch,
      (r.readme_content is not null and length(r.readme_content) > 0) as has_readme,
      r.readme_images, r.preview_image, r.feature_highlights, r.install_commands, r.code_snippet,
      r.archetype, r.ingestion_source, r.is_fork, r.is_archived, r.last_commit_at, r.github_created_at,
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
      coalesce(r.owner_avatar_url, 'https://github.com/' || r.owner || '.png?size=64') as owner_avatar_url,
      r.description, r.editorial_summary, r.github_url, r.website_url,
      r.primary_language, r.topics, r.star_count, r.fork_count, r.watcher_count, r.open_issues_count,
      r.license_name, r.default_branch,
      (r.readme_content is not null and length(r.readme_content) > 0) as has_readme,
      r.readme_images, r.preview_image, r.feature_highlights, r.install_commands, r.code_snippet,
      r.archetype, r.ingestion_source, r.is_fork, r.is_archived, r.last_commit_at, r.github_created_at,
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
    coalesce(c.owner_avatar_url, 'https://github.com/' || c.owner || '.png?size=64') as owner_avatar_url,
    c.description, c.editorial_summary, c.github_url, c.website_url,
    c.primary_language, c.topics, c.star_count, c.fork_count, c.watcher_count, c.open_issues_count,
    c.license_name, c.default_branch,
    (c.readme_content is not null and length(c.readme_content) > 0) as has_readme,
    c.readme_images, c.preview_image, c.feature_highlights, c.install_commands, c.code_snippet,
    c.archetype, c.ingestion_source, c.is_fork, c.is_archived, c.last_commit_at, c.github_created_at,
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

-- 4. Update search_repositories RPC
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
  owner_avatar_url text,
  description text,
  editorial_summary text,
  github_url text,
  website_url text,
  primary_language text,
  topics text[],
  star_count integer,
  fork_count integer,
  watcher_count integer,
  open_issues_count integer,
  license_name text,
  default_branch text,
  has_readme boolean,
  readme_images text[],
  preview_image text,
  feature_highlights text[],
  install_commands text[],
  code_snippet text,
  archetype text,
  ingestion_source text,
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
    coalesce(f.owner_avatar_url, 'https://github.com/' || f.owner || '.png?size=64') as owner_avatar_url,
    f.description, f.editorial_summary, f.github_url, f.website_url,
    f.primary_language, f.topics, f.star_count, f.fork_count, f.watcher_count, f.open_issues_count,
    f.license_name, f.default_branch,
    (f.readme_content is not null and length(f.readme_content) > 0) as has_readme,
    f.readme_images, f.preview_image, f.feature_highlights, f.install_commands, f.code_snippet,
    f.archetype, f.ingestion_source, f.is_fork, f.is_archived, f.last_commit_at, f.github_created_at,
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

-- 5. Update get_related_repositories RPC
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
  owner_avatar_url text,
  description text,
  editorial_summary text,
  github_url text,
  website_url text,
  primary_language text,
  topics text[],
  star_count integer,
  fork_count integer,
  watcher_count integer,
  open_issues_count integer,
  license_name text,
  default_branch text,
  has_readme boolean,
  readme_images text[],
  preview_image text,
  feature_highlights text[],
  install_commands text[],
  code_snippet text,
  archetype text,
  ingestion_source text,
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
    coalesce(r.owner_avatar_url, 'https://github.com/' || r.owner || '.png?size=64') as owner_avatar_url,
    r.description, r.editorial_summary, r.github_url, r.website_url,
    r.primary_language, r.topics, r.star_count, r.fork_count, r.watcher_count, r.open_issues_count,
    r.license_name, r.default_branch,
    (r.readme_content is not null and length(r.readme_content) > 0) as has_readme,
    r.readme_images, r.preview_image, r.feature_highlights, r.install_commands, r.code_snippet,
    r.archetype, r.ingestion_source, r.is_fork, r.is_archived, r.last_commit_at, r.github_created_at,
    r.quality_score, r.moderation_status, r.submitted_by, r.submitted_at, r.last_synced_at,
    p.github_username as submitter_username,
    p.avatar_url as submitter_avatar_url,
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

-- 6. Explicit grants for updated RPCs (allow anonymous & authenticated read discovery)
revoke all on function public.get_discovery_feed(text, integer, integer, uuid[], text) from public;
grant execute on function public.get_discovery_feed(text, integer, integer, uuid[], text) to anon, authenticated, service_role;

revoke all on function public.search_repositories(text, text, text, text, integer, integer, integer, integer, boolean, text, text, integer, integer) from public;
grant execute on function public.search_repositories(text, text, text, text, integer, integer, integer, integer, boolean, text, text, integer, integer) to anon, authenticated, service_role;

revoke all on function public.get_related_repositories(uuid, integer) from public;
grant execute on function public.get_related_repositories(uuid, integer) to anon, authenticated, service_role;
