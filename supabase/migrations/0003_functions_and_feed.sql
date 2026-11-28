-- 0003_functions_and_feed.sql
-- Auth profile trigger, personalized ranking engine, search, related repos, and admin RPCs

-- Automatically create a profile row when a new auth user signs up via GitHub
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_username text;
  v_github_id bigint;
begin
  v_username := coalesce(
    new.raw_user_meta_data ->> 'user_name',
    new.raw_user_meta_data ->> 'preferred_username',
    split_part(coalesce(new.email, new.id::text), '@', 1)
  );

  if exists (
    select 1 from public.profiles
    where github_username = v_username and id <> new.id
  ) then
    v_username := v_username || '-' || substr(new.id::text, 1, 6);
  end if;

  begin
    v_github_id := nullif(new.raw_user_meta_data ->> 'provider_id', '')::bigint;
  exception when others then
    v_github_id := null;
  end;

  insert into public.profiles (
    id,
    github_id,
    github_username,
    display_name,
    avatar_url,
    bio
  )
  values (
    new.id,
    v_github_id,
    v_username,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', v_username),
    new.raw_user_meta_data ->> 'avatar_url',
    new.raw_user_meta_data ->> 'bio'
  )
  on conflict (id) do update set
    github_id = coalesce(excluded.github_id, public.profiles.github_id),
    github_username = coalesce(excluded.github_username, public.profiles.github_username),
    display_name = coalesce(excluded.display_name, public.profiles.display_name),
    avatar_url = coalesce(excluded.avatar_url, public.profiles.avatar_url);

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Save onboarding/settings preferences and seed initial affinity scores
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

        if v_normalized in ('rust', 'python', 'javascript', 'typescript', 'go', 'c', 'c++') then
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

-- Record interaction and update user tag/language affinity with 30-day decay and clamping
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
  if v_user_id is null then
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

  -- Prevent spamming identical positive signals on the same repository within 10 minutes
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

  select lower(trim(primary_language)), topics
  into v_lang, v_topics
  from public.repositories
  where id = p_repository_id;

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

-- Discovery feed RPC supporting 'for_you', 'fresh', and 'trending' tabs
-- Returns enriched repository rows plus user bookmark/star flags
create or replace function public.get_discovery_feed(
  p_tab text default 'for_you',
  p_limit integer default 12,
  p_offset integer default 0,
  p_exclude_ids uuid[] default '{}'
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
  readme_content text,
  readme_images text[],
  preview_image text,
  feature_highlights text[],
  install_commands text[],
  code_snippet text,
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
  feed_reason text,
  rank_score numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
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
      r.license_name, r.default_branch, r.readme_content, r.readme_images,
      r.preview_image, r.feature_highlights, r.install_commands, r.code_snippet,
      r.is_fork, r.is_archived, r.last_commit_at, r.github_created_at,
      r.quality_score, r.moderation_status, r.submitted_by, r.submitted_at, r.last_synced_at,
      p.github_username as submitter_username,
      p.avatar_url as submitter_avatar_url,
      (v_user_id is not null and exists (select 1 from public.bookmarks b where b.user_id = v_user_id and b.repository_id = r.id)) as is_bookmarked,
      (v_user_id is not null and exists (select 1 from public.repository_stars rs where rs.user_id = v_user_id and rs.repository_id = r.id)) as is_starred,
      'Fresh under 100 stars'::text as feed_reason,
      extract(epoch from r.submitted_at)::numeric as rank_score
    from public.repositories r
    left join public.profiles p on p.id = r.submitted_by
    where r.moderation_status = 'approved'
      and r.star_count < 100
      and not (r.id = any(coalesce(p_exclude_ids, '{}')))
      and (
        v_user_id is null
        or not exists (
          select 1 from public.user_interactions ui
          where ui.user_id = v_user_id
            and ui.repository_id = r.id
            and ui.interaction_type in ('hide', 'not_interested')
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
          where s.repository_id = r.id
            and s.captured_at <= now() - interval '24 hours'
          order by s.captured_at desc
          limit 1
        ), 0) as star_growth_recent,
        coalesce((
          select sum(greatest(ui.weight, 0))
          from public.user_interactions ui
          where ui.repository_id = r.id
            and ui.created_at > now() - interval '7 days'
        ), 0) as engagement_7d,
        greatest(1.0, extract(epoch from (now() - r.submitted_at)) / 86400.0) as age_days
      from public.repositories r
      where r.moderation_status = 'approved'
    )
    select
      r.id, r.github_repository_id, r.owner, r.name, r.full_name,
      r.description, r.editorial_summary, r.github_url, r.website_url,
      r.primary_language, r.topics, r.star_count, r.fork_count, r.watcher_count,
      r.license_name, r.default_branch, r.readme_content, r.readme_images,
      r.preview_image, r.feature_highlights, r.install_commands, r.code_snippet,
      r.is_fork, r.is_archived, r.last_commit_at, r.github_created_at,
      r.quality_score, r.moderation_status, r.submitted_by, r.submitted_at, r.last_synced_at,
      p.github_username as submitter_username,
      p.avatar_url as submitter_avatar_url,
      (v_user_id is not null and exists (select 1 from public.bookmarks b where b.user_id = v_user_id and b.repository_id = r.id)) as is_bookmarked,
      (v_user_id is not null and exists (select 1 from public.repository_stars rs where rs.user_id = v_user_id and rs.repository_id = r.id)) as is_starred,
      case
        when m.star_growth_recent > 0 then 'Rising on GitHub & Committer'
        when m.engagement_7d > 0 then 'Active developer interest'
        else 'Recent high-quality release'
      end as feed_reason,
      (
        (least(greatest(m.star_growth_recent, 0), 500) * 1.6)
        + (m.engagement_7d * 3.0)
        + (r.quality_score * 0.25)
      ) / power(m.age_days + 2.0, 0.65)::numeric as rank_score
    from public.repositories r
    join metrics m on m.id = r.id
    left join public.profiles p on p.id = r.submitted_by
    where r.moderation_status = 'approved'
      and not (r.id = any(coalesce(p_exclude_ids, '{}')))
      and (
        v_user_id is null
        or not exists (
          select 1 from public.user_interactions ui
          where ui.user_id = v_user_id
            and ui.repository_id = r.id
            and ui.interaction_type in ('hide', 'not_interested')
        )
      )
    order by rank_score desc, r.submitted_at desc
    limit greatest(1, least(p_limit, 50))
    offset greatest(0, p_offset);
    return;
  end if;

  -- Default: 'for_you' personalized feed with ~20% Fresh injection
  v_fresh_quota := greatest(1, round(greatest(1, least(p_limit, 50)) * 0.20)::integer);
  v_main_quota := greatest(1, least(p_limit, 50)) - v_fresh_quota;

  return query
  with scored as (
    select
      r.*,
      p.github_username as submitter_username,
      p.avatar_url as submitter_avatar_url,
      coalesce((
        select up.affinity_score * exp(-extract(epoch from (now() - up.updated_at)) / (30.0 * 86400.0))
        from public.user_preferences up
        where up.user_id = v_user_id
          and up.kind = 'language'
          and up.tag = lower(coalesce(r.primary_language, ''))
      ), 0) as lang_affinity,
      coalesce((
        select sum(up.affinity_score * exp(-extract(epoch from (now() - up.updated_at)) / (30.0 * 86400.0)))
        from public.user_preferences up
        where up.user_id = v_user_id
          and up.kind = 'topic'
          and up.tag = any(
            array(select lower(t) from unnest(r.topics) as t)
          )
      ), 0) as topic_affinity,
      coalesce((
        select sum(greatest(ui.weight, 0))
        from public.user_interactions ui
        where ui.repository_id = r.id
          and ui.created_at > now() - interval '14 days'
      ), 0) as recent_engagement,
      -- Freshness boost decays over 21 days
      greatest(0, 15.0 * exp(-greatest(0, extract(epoch from (now() - r.submitted_at))) / (21.0 * 86400.0))) as freshness_score,
      -- Deterministic diversity jitter per user/repo/day so feeds stay fresh without breaking pagination
      ((abs(hashtext(r.id::text || coalesce(v_user_id::text, 'anon') || to_char(now(), 'YYYY-MM-DD'))) % 100) / 15.0) as diversity_boost
    from public.repositories r
    left join public.profiles p on p.id = r.submitted_by
    where r.moderation_status = 'approved'
      and not (r.id = any(coalesce(p_exclude_ids, '{}')))
      and (
        v_user_id is null
        or not exists (
          select 1 from public.user_interactions ui
          where ui.user_id = v_user_id
            and ui.repository_id = r.id
            and ui.interaction_type in ('hide', 'not_interested')
        )
      )
  ),
  ranked as (
    select
      s.*,
      (
        (s.lang_affinity * 2.2)
        + (s.topic_affinity * 1.4)
        + s.freshness_score
        + (s.quality_score * 0.35)
        + least(s.recent_engagement, 25.0) * 0.8
        + s.diversity_boost
        - case
            when v_user_id is not null and exists (
              select 1 from public.user_interactions ui2
              where ui2.user_id = v_user_id and ui2.repository_id = s.id and ui2.interaction_type in ('readme_open', 'save', 'star')
            ) then 4.0
            else 0.0
          end
      ) as computed_score
    from scored s
  ),
  main_slice as (
    select
      rk.*,
      row_number() over (order by rk.computed_score desc, rk.submitted_at desc) as rn,
      case
        when rk.lang_affinity > 1.5 or rk.topic_affinity > 1.5 then 'Matches your stack & interests'
        when rk.recent_engagement > 5 then 'Popular with Committer developers'
        else 'Recommended for discovery'
      end as reason_text
    from ranked rk
    order by rk.computed_score desc, rk.submitted_at desc
    limit v_main_quota
    offset greatest(0, floor(p_offset * 0.8)::integer)
  ),
  fresh_slice as (
    select
      rk.*,
      row_number() over (order by rk.submitted_at desc, rk.quality_score desc) as rn,
      'Fresh discovery (<100 stars)'::text as reason_text
    from ranked rk
    where rk.star_count < 100
      and not exists (select 1 from main_slice ms where ms.id = rk.id)
    order by rk.submitted_at desc, rk.quality_score desc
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
    c.license_name, c.default_branch, c.readme_content, c.readme_images,
    c.preview_image, c.feature_highlights, c.install_commands, c.code_snippet,
    c.is_fork, c.is_archived, c.last_commit_at, c.github_created_at,
    c.quality_score, c.moderation_status, c.submitted_by, c.submitted_at, c.last_synced_at,
    c.submitter_username,
    c.submitter_avatar_url,
    (v_user_id is not null and exists (select 1 from public.bookmarks b where b.user_id = v_user_id and b.repository_id = c.id)) as is_bookmarked,
    (v_user_id is not null and exists (select 1 from public.repository_stars rs where rs.user_id = v_user_id and rs.repository_id = c.id)) as is_starred,
    c.reason_text as feed_reason,
    c.computed_score::numeric as rank_score
  from combined c
  order by c.slot_order asc, c.computed_score desc;
end;
$$;

-- Global repository search with combined filters
create or replace function public.search_repositories(
  p_query text default null,
  p_language text default null,
  p_topic text default null,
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
  readme_content text,
  readme_images text[],
  preview_image text,
  feature_highlights text[],
  install_commands text[],
  code_snippet text,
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
  total_count bigint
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
      and (
        nullif(trim(coalesce(p_language, '')), '') is null
        or lower(coalesce(r.primary_language, '')) = lower(trim(p_language))
      )
      and (
        nullif(trim(coalesce(p_topic, '')), '') is null
        or exists (select 1 from unnest(r.topics) t where lower(t) = lower(trim(p_topic)))
      )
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
    f.license_name, f.default_branch, f.readme_content, f.readme_images,
    f.preview_image, f.feature_highlights, f.install_commands, f.code_snippet,
    f.is_fork, f.is_archived, f.last_commit_at, f.github_created_at,
    f.quality_score, f.moderation_status, f.submitted_by, f.submitted_at, f.last_synced_at,
    f.submitter_username,
    f.submitter_avatar_url,
    (auth.uid() is not null and exists (select 1 from public.bookmarks b where b.user_id = auth.uid() and b.repository_id = f.id)) as is_bookmarked,
    (auth.uid() is not null and exists (select 1 from public.repository_stars rs where rs.user_id = auth.uid() and rs.repository_id = f.id)) as is_starred,
    count(*) over () as total_count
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

-- Related repositories for repository detail page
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
  readme_content text,
  readme_images text[],
  preview_image text,
  feature_highlights text[],
  install_commands text[],
  code_snippet text,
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
    select primary_language, topics
    from public.repositories
    where id = p_repository_id
  )
  select
    r.id, r.github_repository_id, r.owner, r.name, r.full_name,
    r.description, r.editorial_summary, r.github_url, r.website_url,
    r.primary_language, r.topics, r.star_count, r.fork_count, r.watcher_count,
    r.license_name, r.default_branch, r.readme_content, r.readme_images,
    r.preview_image, r.feature_highlights, r.install_commands, r.code_snippet,
    r.is_fork, r.is_archived, r.last_commit_at, r.github_created_at,
    r.quality_score, r.moderation_status, r.submitted_by, r.submitted_at, r.last_synced_at,
    p.github_username as submitter_username,
    p.avatar_url as submitter_avatar_url,
    (auth.uid() is not null and exists (select 1 from public.bookmarks b where b.user_id = auth.uid() and b.repository_id = r.id)) as is_bookmarked,
    (auth.uid() is not null and exists (select 1 from public.repository_stars rs where rs.user_id = auth.uid() and rs.repository_id = r.id)) as is_starred
  from public.repositories r
  cross join target t
  left join public.profiles p on p.id = r.submitted_by
  where r.id <> p_repository_id
    and r.moderation_status = 'approved'
  order by
    (case when lower(coalesce(r.primary_language, '')) = lower(coalesce(t.primary_language, '')) then 3 else 0 end)
    + coalesce((select count(*) from unnest(r.topics) rt where rt = any(t.topics)), 0) * 2
    + (r.quality_score / 40.0) desc,
    r.submitted_at desc
  limit greatest(1, least(p_limit, 12));
$$;

-- Verified Admin RPC: Moderate repository and record audit log
create or replace function public.admin_moderate_repository(
  p_repository_id uuid,
  p_action text,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid := auth.uid();
  v_new_status text;
begin
  if not public.is_admin() then
    raise exception 'Admin privileges required';
  end if;

  v_new_status := case p_action
    when 'approve' then 'approved'
    when 'reject' then 'rejected'
    when 'flag' then 'flagged'
    when 'remove_spam' then 'rejected'
    else null
  end;

  if v_new_status is null then
    raise exception 'Invalid moderation action: %', p_action;
  end if;

  update public.repositories
  set
    moderation_status = v_new_status,
    moderation_reason = coalesce(nullif(trim(p_reason), ''), moderation_reason)
  where id = p_repository_id;

  update public.submissions
  set status = v_new_status, notes = coalesce(nullif(trim(p_reason), ''), notes)
  where repository_id = p_repository_id;

  insert into public.moderation_logs (administrator_id, repository_id, action, reason)
  values (v_admin_id, p_repository_id, p_action, nullif(trim(p_reason), ''));
end;
$$;

-- Verified Admin RPC: Suspend or unsuspend user account
create or replace function public.admin_set_user_suspension(
  p_target_user_id uuid,
  p_suspend boolean,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_admin_id uuid := auth.uid();
begin
  if not public.is_admin() then
    raise exception 'Admin privileges required';
  end if;

  if p_target_user_id = v_admin_id then
    raise exception 'Cannot suspend your own administrator account';
  end if;

  update public.profiles
  set is_suspended = p_suspend
  where id = p_target_user_id;

  insert into public.moderation_logs (administrator_id, target_user_id, action, reason)
  values (
    v_admin_id,
    p_target_user_id,
    case when p_suspend then 'suspend_user' else 'unsuspend_user' end,
    nullif(trim(p_reason), '')
  );
end;
$$;
