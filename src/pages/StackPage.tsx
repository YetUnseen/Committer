import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Bookmark,
  Check,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FolderPlus,
  Github,
  Layers,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  LOCAL_STACK_UPDATED_EVENT,
  assignLocalCollection,
  createLocalCollection,
  deleteLocalCollection,
  getLocalCollections,
  getLocalStack,
  importStackFromJson,
  migrateLocalStackToSupabase,
  removeLocalBookmarks,
  updateLocalBookmarkAvailability,
} from '@/lib/local-stack';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useRepoActions } from '@/hooks/useRepoActions';
import { useDocumentMeta } from '@/hooks/useDocumentMeta';
import { useToast } from '@/components/ui/Toast';
import { formatCompactNumber, formatRelativeAge } from '@/lib/constants';
import {
  STARTER_COLLECTION_NAMES,
  exportStackAsJson,
  exportStackAsMarkdown,
  groupStackRepositories,
  type StackGrouping,
} from '@/lib/stack-utils';
import { Input, Select } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { RepoCardSkeleton } from '@/components/ui/Skeleton';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ScopeUpgradeModal } from '@/components/repo/ScopeUpgradeModal';
import { ConnectGitHubModal } from '@/components/auth/ConnectGitHubModal';
import { cn } from '@/lib/cn';
import type { Repository, StackCollection, StackRepository } from '@/types/domain';

const ReadmeDrawer = lazy(() =>
  import('@/components/repo/ReadmeDrawer').then((m) => ({ default: m.ReadmeDrawer })),
);

interface BookmarkRow {
  id: string;
  created_at: string;
  collection_id: string | null;
  notes: string | null;
  availability_status: 'available' | 'archived' | 'unavailable';
  last_checked_at: string | null;
  repositories: Repository;
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function StackPage() {
  useDocumentMeta('My Stack', 'Organize saved GitHub repositories into collections, check availability, and export or import.');
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isCloudMode = Boolean(supabase && user);

  const [localRepos, setLocalRepos] = useState<StackRepository[]>(() => getLocalStack());
  const [localCollections, setLocalCollections] = useState<StackCollection[]>(() => getLocalCollections());

  const [search, setSearch] = useState('');
  const [language, setLanguage] = useState('');
  const [topic, setTopic] = useState('');
  const [activeCollectionId, setActiveCollectionId] = useState<string>('all');
  const [grouping, setGrouping] = useState<StackGrouping>('none');
  const [sortBy, setSortBy] = useState<'saved_desc' | 'saved_asc' | 'stars_desc'>('saved_desc');
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [newCollectionName, setNewCollectionName] = useState('');
  const [creatingCollection, setCreatingCollection] = useState(false);
  const [checkingAvailability, setCheckingAvailability] = useState(false);
  const [migratingLocal, setMigratingLocal] = useState(false);
  const [confirmBulkRemoveOpen, setConfirmBulkRemoveOpen] = useState(false);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [drawerRepo, setDrawerRepo] = useState<Repository | null>(null);

  const {
    starringIds,
    bookmarkingIds,
    scopePromptRepo,
    setScopePromptRepo,
    grantStarPermission,
    toggleBookmark,
    toggleGitHubStar,
    copyCloneCommand,
    trackInteraction,
  } = useRepoActions();

  const refreshLocalState = () => {
    setLocalRepos(getLocalStack());
    setLocalCollections(getLocalCollections());
  };

  useEffect(() => {
    const onLocalUpdated = () => refreshLocalState();
    window.addEventListener(LOCAL_STACK_UPDATED_EVENT, onLocalUpdated);
    return () => window.removeEventListener(LOCAL_STACK_UPDATED_EVENT, onLocalUpdated);
  }, []);

  const collectionsQuery = useQuery({
    queryKey: ['stack-collections', user?.id],
    enabled: isCloudMode,
    queryFn: async () => {
      if (!supabase || !user) return [] as StackCollection[];
      const { data, error } = await supabase
        .from('stack_collections')
        .select('*')
        .eq('user_id', user.id)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data || []) as StackCollection[];
    },
  });

  const stackQuery = useQuery({
    queryKey: ['stack', user?.id ?? 'local'],
    enabled: isCloudMode,
    queryFn: async () => {
      if (!supabase || !user) return [] as StackRepository[];
      const { data, error } = await supabase
        .from('bookmarks')
        .select('id, created_at, collection_id, notes, availability_status, last_checked_at, repositories(*)')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });
      if (error) throw error;

      const rows = (data || []) as unknown as BookmarkRow[];
      return rows
        .filter((row) => Boolean(row.repositories))
        .map((row) => ({
          ...row.repositories,
          bookmark_id: row.id,
          is_bookmarked: true,
          saved_at: row.created_at,
          collection_id: row.collection_id,
          notes: row.notes,
          availability_status: row.availability_status || 'available',
          last_checked_at: row.last_checked_at,
        }));
    },
  });

  const collections = useMemo(() => {
    if (!isCloudMode) return localCollections;
    return [...(collectionsQuery.data || []), ...localCollections];
  }, [collectionsQuery.data, isCloudMode, localCollections]);

  const savedRepos = useMemo(() => {
    if (!isCloudMode) return localRepos;
    const merged = [...(stackQuery.data || [])];
    const seenFull = new Set(merged.map((r) => r.full_name.toLowerCase()));
    for (const lr of localRepos) {
      if (!seenFull.has(lr.full_name.toLowerCase())) {
        merged.push(lr);
      }
    }
    return merged;
  }, [isCloudMode, localRepos, stackQuery.data]);

  const availableLanguages = useMemo(
    () => Array.from(new Set(savedRepos.map((r) => r.primary_language).filter(Boolean) as string[])).sort(),
    [savedRepos],
  );

  const availableTopics = useMemo(
    () => Array.from(new Set(savedRepos.flatMap((r) => r.topics || []))).sort(),
    [savedRepos],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = savedRepos.filter((r) => {
      if (activeCollectionId === 'uncategorized' && r.collection_id !== null) return false;
      if (activeCollectionId !== 'all' && activeCollectionId !== 'uncategorized' && r.collection_id !== activeCollectionId)
        return false;
      if (language && r.primary_language !== language) return false;
      if (topic && !(r.topics || []).includes(topic)) return false;
      if (q) {
        const hay = `${r.full_name} ${r.description || ''} ${r.editorial_summary || ''} ${(r.topics || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'saved_asc') {
      return [...list].sort((a, b) => new Date(a.saved_at).getTime() - new Date(b.saved_at).getTime());
    }
    if (sortBy === 'stars_desc') {
      return [...list].sort((a, b) => b.star_count - a.star_count);
    }
    return list;
  }, [activeCollectionId, language, savedRepos, search, sortBy, topic]);

  const grouped = useMemo(
    () => groupStackRepositories(filtered, grouping, collections),
    [collections, filtered, grouping],
  );

  const selectedList = useMemo(
    () => filtered.filter((r) => selectedIds[r.id]),
    [filtered, selectedIds],
  );

  const handleCreateCollection = async (nameToCreate: string) => {
    const trimmed = nameToCreate.trim();
    if (!trimmed) return;
    setCreatingCollection(true);
    try {
      if (isCloudMode && supabase && user) {
        const { error } = await supabase
          .from('stack_collections')
          .insert({ user_id: user.id, name: trimmed.slice(0, 48) });
        if (error) throw error;
        await queryClient.invalidateQueries({ queryKey: ['stack-collections', user.id] });
      } else {
        createLocalCollection(trimmed);
        refreshLocalState();
      }
      setNewCollectionName('');
      toast({ title: 'Collection created', description: trimmed, tone: 'success' });
    } catch (err) {
      toast({
        title: 'Could not create collection',
        description: err instanceof Error ? err.message : 'Please try another name.',
        tone: 'error',
      });
    } finally {
      setCreatingCollection(false);
    }
  };

  const handleDeleteCollection = async (col: StackCollection) => {
    try {
      if (col.id.startsWith('local-col-') || !isCloudMode) {
        deleteLocalCollection(col.id);
        refreshLocalState();
      } else if (supabase && user) {
        const { error } = await supabase
          .from('stack_collections')
          .delete()
          .eq('user_id', user.id)
          .eq('id', col.id);
        if (error) throw error;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['stack-collections', user.id] }),
          queryClient.invalidateQueries({ queryKey: ['stack', user.id] }),
        ]);
      }
      if (activeCollectionId === col.id) setActiveCollectionId('all');
      toast({ title: 'Collection removed', description: col.name, tone: 'info' });
    } catch (err) {
      toast({
        title: 'Could not delete collection',
        description: err instanceof Error ? err.message : 'Please try again.',
        tone: 'error',
      });
    }
  };

  const handleAssignCollection = async (repoIds: string[], collectionId: string | null) => {
    if (repoIds.length === 0) return;

    const localIds = repoIds.filter((id) => localRepos.some((r) => r.id === id));
    const remoteIds = repoIds.filter((id) => !localIds.includes(id));

    if (localIds.length > 0) {
      assignLocalCollection(localIds, collectionId);
      refreshLocalState();
    }

    if (remoteIds.length > 0 && isCloudMode && supabase && user) {
      const { error } = await supabase
        .from('bookmarks')
        .update({ collection_id: collectionId })
        .eq('user_id', user.id)
        .in('repository_id', remoteIds);
      if (error) {
        toast({ title: 'Could not move items', description: error.message, tone: 'error' });
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ['stack', user.id] });
    }

    toast({ title: 'Updated collection', tone: 'success' });
  };

  const handleBulkRemove = async () => {
    if (selectedList.length === 0) return;
    const ids = selectedList.map((r) => r.id);
    const localIds = ids.filter((id) => localRepos.some((r) => r.id === id));
    const remoteIds = ids.filter((id) => !localIds.includes(id));

    if (localIds.length > 0) {
      removeLocalBookmarks(localIds);
      refreshLocalState();
    }

    if (remoteIds.length > 0 && isCloudMode && supabase && user) {
      const { error } = await supabase
        .from('bookmarks')
        .delete()
        .eq('user_id', user.id)
        .in('repository_id', remoteIds);
      if (error) {
        setConfirmBulkRemoveOpen(false);
        toast({ title: 'Bulk removal failed', description: error.message, tone: 'error' });
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ['stack', user.id] });
    }

    setConfirmBulkRemoveOpen(false);
    setSelectedIds({});
    await queryClient.invalidateQueries({ queryKey: ['feed'] });
    toast({ title: `Removed ${ids.length} repositories from My Stack`, tone: 'info' });
  };

  const handleCheckAvailability = async () => {
    if (filtered.length === 0) return;
    setCheckingAvailability(true);
    let checkedCount = 0;
    let unavailableCount = 0;
    let archivedCount = 0;
    let rateLimited = false;

    try {
      const sample = filtered.slice(0, 15);
      for (const repo of sample) {
        let nextStatus: 'available' | 'archived' | 'unavailable' = 'available';
        try {
          const res = await fetch(`https://api.github.com/repos/${repo.owner}/${repo.name}`, {
            headers: { Accept: 'application/vnd.github+json' },
          });
          if (res.status === 403 || res.status === 429) {
            rateLimited = true;
            break;
          }
          if (res.status === 404 || res.status === 451) {
            nextStatus = 'unavailable';
            unavailableCount++;
          } else if (res.ok) {
            const data = await res.json();
            if (data.archived) {
              nextStatus = 'archived';
              archivedCount++;
            }
          } else {
            continue;
          }
          checkedCount++;
        } catch {
          continue;
        }

        const isLocalItem = localRepos.some((r) => r.id === repo.id);
        if (isLocalItem || !isCloudMode) {
          updateLocalBookmarkAvailability(repo.id, nextStatus);
        } else if (supabase && user) {
          await supabase
            .from('bookmarks')
            .update({ availability_status: nextStatus, last_checked_at: new Date().toISOString() })
            .eq('user_id', user.id)
            .eq('repository_id', repo.id);
        }
      }

      refreshLocalState();
      if (isCloudMode && user) {
        await queryClient.invalidateQueries({ queryKey: ['stack', user.id] });
      }
      toast({
        title: rateLimited ? 'GitHub rate limit reached' : 'Availability check complete',
        description: rateLimited
          ? `Checked ${checkedCount} repo(s) before GitHub rate-limited anonymous checks.`
          : `${checkedCount} checked · ${archivedCount} archived · ${unavailableCount} unavailable.`,
        tone: rateLimited ? 'error' : 'info',
      });
    } finally {
      setCheckingAvailability(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { importedCount, collectionsCreated } = importStackFromJson(text);
      refreshLocalState();
      await queryClient.invalidateQueries({ queryKey: ['feed'] });
      toast({
        title: 'Stack imported',
        description: `Added ${importedCount} repositories and ${collectionsCreated} collections.`,
        tone: 'success',
      });
    } catch (err) {
      toast({
        title: 'Import failed',
        description: err instanceof Error ? err.message : 'Invalid stack JSON file.',
        tone: 'error',
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleMigrateLocalToCloud = async () => {
    if (!user) return;
    setMigratingLocal(true);
    try {
      const result = await migrateLocalStackToSupabase(user.id);
      refreshLocalState();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['stack', user.id] }),
        queryClient.invalidateQueries({ queryKey: ['stack-collections', user.id] }),
      ]);
      toast({
        title: 'Local stack synced',
        description:
          result.remainingLocalRepos > 0
            ? `Synced ${result.migratedRepos} indexed repo(s); ${result.remainingLocalRepos} live GitHub repo(s) remain saved locally.`
            : `Synced ${result.migratedRepos} repositories and ${result.collectionsSynced} collections to your account.`,
        tone: 'success',
      });
    } catch (err) {
      toast({
        title: 'Sync failed',
        description: err instanceof Error ? err.message : 'Could not migrate local stack.',
        tone: 'error',
      });
    } finally {
      setMigratingLocal(false);
    }
  };

  const handleCopy = async (repo: Repository) => {
    await copyCloneCommand(repo);
    setCopiedId(repo.id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <div className="border-b border-[var(--border-subtle)] pb-5 flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-editorial">My Stack</h1>
            <Badge variant={isCloudMode ? 'success' : 'neutral'}>
              {isCloudMode ? 'Synced' : 'Saved Locally'}
            </Badge>
          </div>
          <p className="mt-1 text-sm text-[var(--text-secondary)] tabular-nums">
            {savedRepos.length} saved {savedRepos.length === 1 ? 'tool' : 'tools'} across {collections.length} custom{' '}
            {collections.length === 1 ? 'collection' : 'collections'}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleImportFile}
            className="hidden"
            aria-label="Import stack JSON file"
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" />
            Import JSON
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={checkingAvailability}
            disabled={filtered.length === 0}
            onClick={handleCheckAvailability}
          >
            <Activity className="h-3.5 w-3.5" />
            Check Status
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={filtered.length === 0}
            onClick={() => downloadTextFile('committer-stack.json', exportStackAsJson(filtered, collections), 'application/json')}
          >
            <Download className="h-3.5 w-3.5" />
            JSON
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={filtered.length === 0}
            onClick={() => downloadTextFile('committer-stack.md', exportStackAsMarkdown(filtered, collections), 'text/markdown')}
          >
            <Download className="h-3.5 w-3.5" />
            Markdown
          </Button>
          {!user && savedRepos.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setConnectModalOpen(true)}>
              <Github className="h-3.5 w-3.5" />
              Sync Optional
            </Button>
          )}
        </div>
      </div>

      {/* Optional local-to-cloud migration prompt when signed in with local items */}
      {isCloudMode && (localRepos.length > 0 || localCollections.length > 0) && (
        <Card className="p-4 border-[var(--accent)]/40 bg-[var(--accent-soft)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs sm:text-sm text-[var(--text-primary)]">
            You have <strong>{localRepos.length}</strong> repository(s) and <strong>{localCollections.length}</strong>{' '}
            collection(s) saved locally in this browser. Sync indexed items to your GitHub-connected account?
          </div>
          <Button size="sm" variant="primary" loading={migratingLocal} onClick={handleMigrateLocalToCloud}>
            <CloudUpload className="h-3.5 w-3.5" />
            Sync Local Stack
          </Button>
        </Card>
      )}

      {/* Collections Bar */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveCollectionId('all')}
            className={cn(
              'rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors',
              activeCollectionId === 'all'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]',
            )}
          >
            All ({savedRepos.length})
          </button>
          {collections.map((col) => (
            <div key={col.id} className="inline-flex items-center">
              <button
                type="button"
                onClick={() => setActiveCollectionId(col.id)}
                className={cn(
                  'rounded-l-lg border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors',
                  activeCollectionId === col.id
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]',
                )}
              >
                {col.name}
              </button>
              <button
                type="button"
                onClick={() => handleDeleteCollection(col)}
                aria-label={`Delete collection ${col.name}`}
                className="rounded-r-lg border border-l-0 border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-1.5 py-1.5 text-[11px] text-[var(--text-muted)] hover:text-red-400 cursor-pointer"
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setActiveCollectionId('uncategorized')}
            className={cn(
              'rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors',
              activeCollectionId === 'uncategorized'
                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]',
            )}
          >
            Uncategorized
          </button>
        </div>

        {/* Create Collection + Starter Quick-Add */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Input
              value={newCollectionName}
              onChange={(e) => setNewCollectionName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && newCollectionName.trim()) {
                  e.preventDefault();
                  handleCreateCollection(newCollectionName);
                }
              }}
              placeholder="New collection name..."
              className="h-8 w-48 text-xs"
            />
            <Button
              size="sm"
              variant="secondary"
              loading={creatingCollection}
              disabled={!newCollectionName.trim()}
              onClick={() => handleCreateCollection(newCollectionName)}
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Add Collection
            </Button>
          </div>
          {collections.length === 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-muted)]">
              <span>Quick presets:</span>
              {STARTER_COLLECTION_NAMES.slice(0, 4).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handleCreateCollection(preset)}
                  className="rounded border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  + {preset}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Filters & Grouping */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative">
          <Search className="h-4 w-4 text-[var(--text-muted)] absolute left-3 top-3 pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search saved stack..."
            className="pl-9"
          />
        </div>

        <Select value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Filter stack by language">
          <option value="">All languages</option>
          {availableLanguages.map((lang) => (
            <option key={lang} value={lang}>
              {lang}
            </option>
          ))}
        </Select>

        <Select value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Filter stack by topic">
          <option value="">All topics</option>
          {availableTopics.map((t) => (
            <option key={t} value={t}>
              #{t}
            </option>
          ))}
        </Select>

        <Select value={grouping} onChange={(e) => setGrouping(e.target.value as StackGrouping)} aria-label="Group stack">
          <option value="none">No grouping</option>
          <option value="collection">Group by collection</option>
          <option value="language">Group by language</option>
          <option value="topic">Group by topic</option>
        </Select>

        <Select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} aria-label="Sort saved stack">
          <option value="saved_desc">Date saved (newest)</option>
          <option value="saved_asc">Date saved (oldest)</option>
          <option value="stars_desc">Most GitHub stars</option>
        </Select>
      </div>

      {/* Bulk Action Toolbar */}
      {selectedList.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-4 py-2.5 text-xs">
          <span className="font-medium text-[var(--text-primary)]">{selectedList.length} selected</span>
          <div className="flex flex-wrap items-center gap-2">
            {collections.length > 0 && (
              <Select
                className="h-8 text-xs"
                defaultValue=""
                onChange={(e) => {
                  const val = e.target.value;
                  if (val) handleAssignCollection(selectedList.map((r) => r.id), val === 'none' ? null : val);
                }}
              >
                <option value="" disabled>
                  Move to collection...
                </option>
                <option value="none">Uncategorized</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                const script = selectedList
                  .map((r) => `git clone https://github.com/${r.owner}/${r.name}.git`)
                  .join('\n');
                await navigator.clipboard.writeText(script);
                toast({ title: 'Copied bulk clone script', tone: 'success' });
              }}
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Clones
            </Button>
            <Button size="sm" variant="danger" onClick={() => setConfirmBulkRemoveOpen(true)}>
              <Trash2 className="h-3.5 w-3.5" />
              Remove Selected
            </Button>
          </div>
        </div>
      )}

      {/* Stack Content */}
      <div>
        {isCloudMode && stackQuery.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2">
            <RepoCardSkeleton />
            <RepoCardSkeleton />
          </div>
        ) : savedRepos.length === 0 ? (
          <EmptyState
            icon={<Bookmark className="h-5 w-5" />}
            title="Your Stack is empty"
            description="Save repositories from Discover or Search—they persist automatically in your browser without requiring an account, or import a JSON stack."
            action={
              <>
                <Link to="/discover">
                  <Button variant="primary">Explore Discovery Feed</Button>
                </Link>
                <Button variant="secondary" onClick={() => fileInputRef.current?.click()}>
                  <Upload className="h-4 w-4" />
                  Import JSON Stack
                </Button>
              </>
            }
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={<Layers className="h-5 w-5" />}
            title="No saved repositories match your filters"
            description="Reset your collection, language, topic, or search query to see your saved tools."
            action={
              <Button
                variant="secondary"
                onClick={() => {
                  setSearch('');
                  setLanguage('');
                  setTopic('');
                  setActiveCollectionId('all');
                }}
              >
                Reset filters
              </Button>
            }
          />
        ) : (
          <div className="space-y-6">
            {grouped.map((group) => (
              <section key={group.groupKey} className="space-y-2.5">
                {grouping !== 'none' && (
                  <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    <span>{group.label}</span>
                    <span>{group.items.length}</span>
                  </div>
                )}

                <div className="space-y-2.5">
                  {group.items.map((repo) => (
                    <Card key={`${group.groupKey}-${repo.id}`} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedIds[repo.id])}
                          onChange={(e) =>
                            setSelectedIds((prev) => ({ ...prev, [repo.id]: e.target.checked }))
                          }
                          aria-label={`Select ${repo.full_name}`}
                          className="mt-1 rounded border-[var(--border-subtle)] cursor-pointer"
                        />

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Link
                              to={`/repo/${repo.owner}/${repo.name}`}
                              className="font-mono text-sm sm:text-base font-semibold text-[var(--text-primary)] hover:text-[var(--accent)]"
                            >
                              {repo.full_name}
                            </Link>
                            {repo.primary_language && <Badge variant="neutral">{repo.primary_language}</Badge>}
                            <Badge variant="neutral" className="font-mono tabular-nums">
                              ★ {formatCompactNumber(repo.star_count)}
                            </Badge>
                            {repo.availability_status !== 'available' && (
                              <Badge variant="warning">{repo.availability_status}</Badge>
                            )}
                          </div>
                          <p className="mt-1 text-sm text-[var(--text-secondary)] line-clamp-2">
                            {repo.editorial_summary || repo.description}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[var(--text-muted)]">
                            <span>Saved {formatRelativeAge(repo.saved_at)}</span>
                            {collections.length > 0 && (
                              <select
                                value={repo.collection_id || ''}
                                onChange={(e) =>
                                  handleAssignCollection([repo.id], e.target.value ? e.target.value : null)
                                }
                                aria-label={`Collection for ${repo.full_name}`}
                                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                              >
                                <option value="">Uncategorized</option>
                                {collections.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setDrawerRepo(repo);
                            trackInteraction(repo, 'readme_open');
                          }}
                        >
                          README
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => handleCopy(repo)}>
                          {copiedId === repo.id ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedId === repo.id ? 'Copied' : 'Clone'}
                        </Button>
                        <a
                          href={repo.github_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          GitHub
                        </a>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-8 w-8 text-[var(--text-muted)] hover:text-red-400"
                          loading={Boolean(bookmarkingIds[repo.id])}
                          onClick={async () => {
                            await toggleBookmark(repo);
                            refreshLocalState();
                          }}
                          aria-label={`Remove ${repo.full_name} from stack`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </Card>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmBulkRemoveOpen}
        onClose={() => setConfirmBulkRemoveOpen(false)}
        onConfirm={handleBulkRemove}
        title="Remove selected repositories?"
        description={`This will remove ${selectedList.length} selected ${selectedList.length === 1 ? 'repository' : 'repositories'} from your saved Stack. You can bookmark them again later.`}
        confirmLabel="Remove Selected"
      />

      {drawerRepo && (
        <Suspense fallback={null}>
          <ReadmeDrawer
            repo={drawerRepo}
            onClose={() => setDrawerRepo(null)}
            onToggleStar={toggleGitHubStar}
            onToggleBookmark={async (r) => {
              await toggleBookmark(r);
              refreshLocalState();
            }}
            onCopyClone={copyCloneCommand}
            starring={Boolean(starringIds[drawerRepo.id])}
            bookmarking={Boolean(bookmarkingIds[drawerRepo.id])}
          />
        </Suspense>
      )}

      <ScopeUpgradeModal
        repo={scopePromptRepo}
        onClose={() => setScopePromptRepo(null)}
        onAuthorize={grantStarPermission}
      />

      <ConnectGitHubModal
        open={connectModalOpen}
        reason="sync_stack"
        onClose={() => setConnectModalOpen(false)}
      />
    </div>
  );
}
