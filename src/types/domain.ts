export type FeedTab = 'for_you' | 'fresh' | 'trending';
export type FeedViewMode = 'editorial' | 'compact';
export type RepoArchetype = 'cli' | 'web_app' | 'library' | 'self_hosted' | 'dev_utility';
export type ModerationStatus = 'approved' | 'flagged' | 'pending' | 'rejected';

export type InteractionType =
  | 'star'
  | 'unstar'
  | 'save'
  | 'unsave'
  | 'readme_open'
  | 'demo_open'
  | 'clone_copy'
  | 'view_dwell'
  | 'hide'
  | 'not_interested'
  | 'skip';

export interface Profile {
  id: string;
  github_id: number | null;
  github_username: string;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  preferred_technologies: string[];
  onboarding_completed: boolean;
  role: 'user' | 'admin';
  is_suspended: boolean;
  created_at: string;
  updated_at: string;
}

export interface Repository {
  id: string;
  github_repository_id: number;
  owner: string;
  name: string;
  full_name: string;
  owner_avatar_url?: string | null;
  description: string | null;
  editorial_summary: string | null;
  github_url: string;
  website_url: string | null;
  primary_language: string | null;
  topics: string[];
  star_count: number;
  fork_count: number;
  watcher_count: number;
  open_issues_count?: number;
  license_name: string | null;
  default_branch: string;
  readme_content?: string | null;
  has_readme?: boolean;
  readme_images: string[];
  preview_image: string | null;
  feature_highlights: string[];
  install_commands: string[];
  code_snippet: string | null;
  archetype?: RepoArchetype;
  ingestion_source?: 'github_ingest' | 'submission' | 'github_live';
  is_fork: boolean;
  fork_ahead_by?: number | null;
  is_archived: boolean;
  last_commit_at: string | null;
  github_created_at: string | null;
  quality_score: number;
  quality_breakdown?: Record<string, number>;
  moderation_status: ModerationStatus;
  moderation_reason?: string | null;
  submitted_by: string | null;
  submitted_at: string;
  last_synced_at: string;
  submitter_username?: string | null;
  submitter_avatar_url?: string | null;
  is_bookmarked?: boolean;
  is_starred?: boolean;
  star_growth_7d?: number;
  feed_reason?: string | null;
  rank_score?: number;
}

export interface PublicCreatorProfile {
  username: string;
  display_name: string | null;
  avatar_url: string;
  bio: string | null;
  blog: string | null;
  location: string | null;
  company: string | null;
  public_repos_count: number;
  followers_count: number;
  following_count: number;
  created_at: string | null;
  github_url: string;
  preferred_technologies?: string[];
}

export interface StackCollection {
  id: string;
  user_id: string;
  name: string;
  color: string;
  sort_order: number;
  created_at: string;
}

export interface StackRepository extends Repository {
  bookmark_id: string;
  saved_at: string;
  collection_id: string | null;
  notes: string | null;
  availability_status: 'available' | 'archived' | 'unavailable';
  last_checked_at: string | null;
}

export interface CreatorRepoAnalytics {
  repository_id: string;
  owner: string;
  name: string;
  full_name: string;
  primary_language: string | null;
  moderation_status: ModerationStatus;
  moderation_reason: string | null;
  quality_score: number;
  submitted_at: string;
  last_synced_at: string;
  github_star_count: number;
  github_fork_count: number;
  github_watcher_count: number;
  star_snapshots: Array<{ star_count: number; captured_at: string }>;
  platform_impressions: number;
  platform_readme_opens: number;
  platform_stack_saves: number;
  platform_demo_opens: number;
  platform_clone_copies: number;
  platform_stars: number;
  platform_engagement_7d: number;
}

export interface GitHubConnectionStatus {
  connected: boolean;
  scopes: string[];
  github_login: string | null;
  has_star_scope: boolean;
  updated_at: string | null;
}

export interface UserGitHubRepoItem {
  github_repository_id: number;
  owner: string;
  name: string;
  full_name: string;
  description: string | null;
  github_url: string;
  primary_language: string | null;
  star_count: number;
  is_fork: boolean;
  updated_at: string;
  permission_role?: 'owner' | 'maintainer';
}

export interface RepoPreviewResponse {
  preview: {
    github_repository_id: number;
    owner: string;
    name: string;
    full_name: string;
    owner_avatar_url: string;
    description: string | null;
    github_url: string;
    website_url: string | null;
    primary_language: string | null;
    topics: string[];
    star_count: number;
    fork_count: number;
    watcher_count: number;
    license_name: string | null;
    default_branch: string;
    readme_content: string | null;
    readme_images: string[];
    preview_image: string | null;
    feature_highlights: string[];
    install_commands: string[];
    code_snippet: string;
    archetype: RepoArchetype;
    can_manage: boolean;
    is_fork: boolean;
    fork_ahead_by: number | null;
    is_archived: boolean;
    last_commit_at: string | null;
    github_created_at: string;
    quality: {
      passed: boolean;
      moderationStatus: 'approved' | 'flagged' | 'rejected';
      qualityScore: number;
      failures: string[];
      warnings: string[];
      breakdown: Record<string, number>;
    };
  };
  duplicate: {
    exists: boolean;
    repository_id?: string;
    full_name?: string;
    moderation_status?: ModerationStatus;
    is_owner_submitter: boolean;
  };
}

export interface SearchFilters {
  query: string;
  language: string;
  topic: string;
  owner: string;
  minStars: string;
  maxStars: string;
  submittedWithinDays: string;
  updatedWithinDays: string;
  hasDemo: boolean;
  activityLevel: string;
  sort: 'relevance' | 'stars' | 'newest' | 'updated' | 'quality';
}

export interface SearchFacetItem {
  name: string;
  count: number;
}

export interface SearchFacets {
  languages: SearchFacetItem[];
  topics: SearchFacetItem[];
}
