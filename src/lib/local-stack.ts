import { z } from 'zod';
import { parseGitHubUrl, validatePublicHttpUrl } from '@/lib/github-utils';
import { supabase } from '@/lib/supabase';
import type { Repository, StackCollection, StackRepository } from '@/types/domain';

export const LOCAL_STACK_STORAGE_KEY = 'committer_local_stack_v1';
export const LOCAL_COLLECTIONS_STORAGE_KEY = 'committer_local_collections_v1';
export const LOCAL_STACK_UPDATED_EVENT = 'committer:local-stack-updated';

function emitLocalStackUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCAL_STACK_UPDATED_EVENT));
  }
}

function generateLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function getLocalStack(): StackRepository[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_STACK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StackRepository[]) : [];
  } catch {
    return [];
  }
}

function saveLocalStack(items: StackRepository[]) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  window.localStorage.setItem(LOCAL_STACK_STORAGE_KEY, JSON.stringify(items));
  emitLocalStackUpdated();
}

export function getLocalCollections(): StackCollection[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_COLLECTIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StackCollection[]) : [];
  } catch {
    return [];
  }
}

function saveLocalCollections(collections: StackCollection[]) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  window.localStorage.setItem(LOCAL_COLLECTIONS_STORAGE_KEY, JSON.stringify(collections));
  emitLocalStackUpdated();
}

export function matchesRepositoryIdentity(
  a: Pick<Repository, 'id' | 'github_repository_id' | 'full_name'>,
  b: Pick<Repository, 'id' | 'github_repository_id' | 'full_name'>,
): boolean {
  if (a.github_repository_id && b.github_repository_id && a.github_repository_id === b.github_repository_id) {
    return true;
  }
  if (a.id && b.id && a.id === b.id) return true;
  return a.full_name.toLowerCase() === b.full_name.toLowerCase();
}

export function isRepoInLocalStack(repo: Pick<Repository, 'id' | 'github_repository_id' | 'full_name'>): boolean {
  return getLocalStack().some((item) => matchesRepositoryIdentity(item, repo));
}

export function toggleLocalBookmark(repo: Repository): { saved: boolean; stack: StackRepository[] } {
  const current = getLocalStack();
  const existsIdx = current.findIndex((item) => matchesRepositoryIdentity(item, repo));

  if (existsIdx >= 0) {
    const next = current.filter((_, idx) => idx !== existsIdx);
    saveLocalStack(next);
    return { saved: false, stack: next };
  }

  const nowIso = new Date().toISOString();
  const newItem: StackRepository = {
    ...repo,
    bookmark_id: generateLocalId('local-bm'),
    is_bookmarked: true,
    saved_at: nowIso,
    collection_id: null,
    notes: null,
    availability_status: repo.is_archived ? 'archived' : 'available',
    last_checked_at: null,
  };
  const next = [newItem, ...current];
  saveLocalStack(next);
  return { saved: true, stack: next };
}

export function removeLocalBookmarks(repoIds: string[]): StackRepository[] {
  const idSet = new Set(repoIds);
  const next = getLocalStack().filter((item) => !idSet.has(item.id));
  saveLocalStack(next);
  return next;
}

export function createLocalCollection(name: string, color = 'blue'): StackCollection {
  const trimmed = name.trim().slice(0, 48);
  if (!trimmed) {
    throw new Error('Collection name cannot be empty.');
  }
  const existing = getLocalCollections();
  if (existing.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) {
    throw new Error(`Collection "${trimmed}" already exists.`);
  }

  const created: StackCollection = {
    id: generateLocalId('local-col'),
    user_id: 'local',
    name: trimmed,
    color,
    sort_order: existing.length,
    created_at: new Date().toISOString(),
  };

  saveLocalCollections([...existing, created]);
  return created;
}

export function deleteLocalCollection(collectionId: string): void {
  const nextCols = getLocalCollections().filter((c) => c.id !== collectionId);
  saveLocalCollections(nextCols);

  const stack = getLocalStack();
  const updatedStack = stack.map((item) =>
    item.collection_id === collectionId ? { ...item, collection_id: null } : item,
  );
  saveLocalStack(updatedStack);
}

export function assignLocalCollection(repoIds: string[], collectionId: string | null): StackRepository[] {
  const idSet = new Set(repoIds);
  const next = getLocalStack().map((item) =>
    idSet.has(item.id) ? { ...item, collection_id: collectionId } : item,
  );
  saveLocalStack(next);
  return next;
}

export function updateLocalBookmarkAvailability(
  repoId: string,
  status: 'available' | 'archived' | 'unavailable',
): void {
  const nowIso = new Date().toISOString();
  const next = getLocalStack().map((item) =>
    item.id === repoId ? { ...item, availability_status: status, last_checked_at: nowIso } : item,
  );
  saveLocalStack(next);
}

const ImportCollectionSchema = z.object({
  name: z.string().trim().min(1).max(48),
  color: z.string().trim().max(24).optional(),
  sort_order: z.number().int().optional(),
});

const ImportRepoSchema = z.object({
  github_repository_id: z.number().int().positive().optional(),
  owner: z.string().trim().min(1).max(100).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  full_name: z.string().trim().min(3).max(240).optional(),
  github_url: z.string().trim().optional(),
  website_url: z.string().nullable().optional(),
  primary_language: z.string().nullable().optional(),
  topics: z.array(z.string()).optional(),
  star_count: z.number().int().nonnegative().optional(),
  fork_count: z.number().int().nonnegative().optional(),
  open_issues_count: z.number().int().nonnegative().optional(),
  license_name: z.string().nullable().optional(),
  default_branch: z.string().optional(),
  collection: z.string().trim().max(48).nullable().optional(),
  availability_status: z.enum(['available', 'archived', 'unavailable']).optional(),
  saved_at: z.string().optional(),
  description: z.string().nullable().optional(),
  owner_avatar_url: z.string().nullable().optional(),
});

const ImportPayloadSchema = z.union([
  z.object({
    collections: z.array(ImportCollectionSchema).optional(),
    repositories: z.array(ImportRepoSchema),
  }),
  z.array(ImportRepoSchema),
]);

export function importStackFromJson(rawJson: string): { importedCount: number; collectionsCreated: number } {
  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid JSON file. Export a stack JSON file from Committer or provide a valid repository list.');
  }

  const parsed = ImportPayloadSchema.safeParse(parsedRaw);
  if (!parsed.success) {
    throw new Error('JSON structure does not match a Committer Stack export.');
  }

  const incomingCols = Array.isArray(parsed.data) ? [] : parsed.data.collections || [];
  const incomingRepos = Array.isArray(parsed.data) ? parsed.data : parsed.data.repositories;

  const collections = [...getLocalCollections()];
  let collectionsCreated = 0;

  const ensureCollection = (name: string, color = 'blue'): StackCollection => {
    const trimmed = name.trim().slice(0, 48);
    const existing = collections.find((c) => c.name.toLowerCase() === trimmed.toLowerCase());
    if (existing) return existing;
    const created: StackCollection = {
      id: generateLocalId('local-col'),
      user_id: 'local',
      name: trimmed,
      color,
      sort_order: collections.length,
      created_at: new Date().toISOString(),
    };
    collections.push(created);
    collectionsCreated++;
    return created;
  };

  for (const col of incomingCols) {
    ensureCollection(col.name, col.color || 'blue');
  }

  const currentStack = [...getLocalStack()];
  let importedCount = 0;
  const nowIso = new Date().toISOString();

  for (const item of incomingRepos.slice(0, 250)) {
    const ghParsed = parseGitHubUrl(item.github_url || item.full_name || `${item.owner || ''}/${item.name || ''}`);
    if (!ghParsed) continue;

    const fullName = `${ghParsed.owner}/${ghParsed.name}`;
    const ghRepoId = item.github_repository_id ?? Math.abs(hashString(fullName.toLowerCase()));
    const colObj = item.collection ? ensureCollection(item.collection) : null;

    const already = currentStack.find(
      (existing) =>
        existing.full_name.toLowerCase() === fullName.toLowerCase() ||
        (item.github_repository_id && existing.github_repository_id === item.github_repository_id),
    );
    if (already) {
      if (colObj && !already.collection_id) {
        already.collection_id = colObj.id;
      }
      continue;
    }

    const safeWebsite = validatePublicHttpUrl(item.website_url);
    const entry: StackRepository = {
      id: `gh-${ghRepoId}`,
      github_repository_id: ghRepoId,
      owner: ghParsed.owner,
      name: ghParsed.name,
      full_name: fullName,
      owner_avatar_url: validatePublicHttpUrl(item.owner_avatar_url) || `https://github.com/${ghParsed.owner}.png?size=64`,
      description: item.description ?? null,
      editorial_summary: null,
      github_url: ghParsed.canonicalUrl,
      website_url: safeWebsite,
      primary_language: item.primary_language ?? null,
      topics: Array.isArray(item.topics) ? item.topics.map((t) => String(t).toLowerCase()).slice(0, 12) : [],
      star_count: item.star_count ?? 0,
      fork_count: item.fork_count ?? 0,
      watcher_count: 0,
      open_issues_count: item.open_issues_count ?? 0,
      license_name: item.license_name ?? null,
      default_branch: item.default_branch || 'main',
      readme_images: [],
      preview_image: null,
      feature_highlights: [],
      install_commands: [`git clone ${ghParsed.canonicalUrl}.git`, `cd ${ghParsed.name}`],
      code_snippet: null,
      ingestion_source: 'github_live',
      is_fork: false,
      is_archived: item.availability_status === 'archived',
      last_commit_at: nowIso,
      github_created_at: null,
      quality_score: 70,
      moderation_status: 'approved',
      submitted_by: null,
      submitted_at: item.saved_at || nowIso,
      last_synced_at: nowIso,
      bookmark_id: generateLocalId('local-bm'),
      is_bookmarked: true,
      saved_at: item.saved_at || nowIso,
      collection_id: colObj?.id ?? null,
      notes: null,
      availability_status: item.availability_status || 'available',
      last_checked_at: null,
    };

    currentStack.unshift(entry);
    importedCount++;
  }

  saveLocalCollections(collections);
  saveLocalStack(currentStack);
  return { importedCount, collectionsCreated };
}

function hashString(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return h || 1;
}

export async function migrateLocalStackToSupabase(userId: string): Promise<{
  migratedRepos: number;
  remainingLocalRepos: number;
  collectionsSynced: number;
}> {
  if (!supabase) {
    throw new Error('Supabase is not configured on this instance.');
  }

  const localCols = getLocalCollections();
  const localRepos = getLocalStack();
  if (localRepos.length === 0 && localCols.length === 0) {
    return { migratedRepos: 0, remainingLocalRepos: 0, collectionsSynced: 0 };
  }

  // 1. Ensure collections exist in Supabase and map local collection IDs -> remote UUIDs
  const { data: existingCols } = await supabase
    .from('stack_collections')
    .select('*')
    .eq('user_id', userId);

  const remoteColMap = new Map<string, string>();
  const remoteByName = new Map<string, StackCollection>();
  for (const col of (existingCols || []) as StackCollection[]) {
    remoteByName.set(col.name.toLowerCase(), col);
  }

  let collectionsSynced = 0;
  for (const col of localCols) {
    const matched = remoteByName.get(col.name.toLowerCase());
    if (matched) {
      remoteColMap.set(col.id, matched.id);
    } else {
      const { data: inserted, error } = await supabase
        .from('stack_collections')
        .insert({ user_id: userId, name: col.name, color: col.color, sort_order: col.sort_order })
        .select('id')
        .single();
      if (!error && inserted?.id) {
        remoteColMap.set(col.id, inserted.id);
        collectionsSynced++;
      }
    }
  }

  // 2. Match local repos to indexed Supabase repositories by github_repository_id
  const ghIds = localRepos.map((r) => r.github_repository_id).filter((id) => Number.isFinite(id) && id > 0);
  const { data: dbRepos } = ghIds.length
    ? await supabase.from('repositories').select('id, github_repository_id').in('github_repository_id', ghIds)
    : { data: [] };

  const ghToDbId = new Map<number, string>();
  for (const row of (dbRepos || []) as Array<{ id: string; github_repository_id: number }>) {
    ghToDbId.set(row.github_repository_id, row.id);
  }

  let migratedRepos = 0;
  const remainingLocal: StackRepository[] = [];

  for (const item of localRepos) {
    const dbRepoId = ghToDbId.get(item.github_repository_id);
    if (!dbRepoId) {
      remainingLocal.push(item);
      continue;
    }

    const remoteColId = item.collection_id ? remoteColMap.get(item.collection_id) ?? null : null;
    const { error } = await supabase.from('bookmarks').upsert(
      {
        user_id: userId,
        repository_id: dbRepoId,
        collection_id: remoteColId,
        availability_status: item.availability_status,
      },
      { onConflict: 'user_id,repository_id' },
    );
    if (error) {
      remainingLocal.push(item);
    } else {
      migratedRepos++;
    }
  }

  saveLocalStack(remainingLocal);
  if (remainingLocal.length === 0) {
    saveLocalCollections([]);
  }

  return {
    migratedRepos,
    remainingLocalRepos: remainingLocal.length,
    collectionsSynced,
  };
}
