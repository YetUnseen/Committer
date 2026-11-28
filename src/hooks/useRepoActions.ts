import { useState } from 'react';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { recordAnonymousInteraction } from '@/lib/anonymous-telemetry';
import { toggleLocalBookmark } from '@/lib/local-stack';
import { invokeEdgeFunction, EdgeFunctionError, supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/Toast';
import type { InteractionType, PublicCreatorProfile, Repository } from '@/types/domain';

export function useRepoActions() {
  const { isConfigured, user, signInWithGitHub } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [starringIds, setStarringIds] = useState<Record<string, boolean>>({});
  const [bookmarkingIds, setBookmarkingIds] = useState<Record<string, boolean>>({});
  const [scopePromptRepo, setScopePromptRepo] = useState<Repository | null>(null);

  const trackInteraction = async (
    repoOrId: string | Pick<Repository, 'id' | 'primary_language' | 'topics'>,
    interactionType: InteractionType,
  ) => {
    const repoObj = typeof repoOrId === 'string' ? null : repoOrId;
    const repoId = typeof repoOrId === 'string' ? repoOrId : repoOrId.id;

    if (repoObj) {
      recordAnonymousInteraction(repoObj, interactionType);
    }

    if (user && supabase && !repoId.startsWith('gh-')) {
      try {
        await supabase.rpc('record_user_interaction', {
          p_repository_id: repoId,
          p_interaction_type: interactionType,
        });
      } catch {
        // Non-blocking telemetry
      }
    }
  };

  const updateRepoInCaches = (repoId: string, updater: (repo: Repository) => Repository | null) => {
    queryClient.setQueriesData<InfiniteData<Repository[]>>({ queryKey: ['feed'] }, (old) => {
      if (!old) return old;
      return {
        ...old,
        pages: old.pages.map((page) =>
          page
            .map((item) => (item.id === repoId ? updater(item) : item))
            .filter((item): item is Repository => item !== null),
        ),
      };
    });

    queryClient.setQueriesData<Repository[]>({ queryKey: ['search'] }, (old) => {
      if (!Array.isArray(old)) return old;
      return old
        .map((item) => (item.id === repoId ? updater(item) : item))
        .filter((item): item is Repository => item !== null);
    });

    queryClient.setQueriesData<{ repos: Repository[]; totalCount: number }>({ queryKey: ['search-results'] }, (old) => {
      if (!old || !Array.isArray(old.repos)) return old;
      const nextRepos = old.repos
        .map((item) => (item.id === repoId ? updater(item) : item))
        .filter((item): item is Repository => item !== null);
      return { ...old, repos: nextRepos };
    });

    queryClient.setQueriesData<{ profile: PublicCreatorProfile; repositories: Repository[] } | null>(
      { queryKey: ['public-profile'] },
      (old) => {
        if (!old) return old;
        return {
          ...old,
          repositories: old.repositories
            .map((item) => (item.id === repoId ? updater(item) : item))
            .filter((item): item is Repository => item !== null),
        };
      },
    );

    queryClient.setQueriesData<Repository | null>({ queryKey: ['repo-detail'] }, (old) => {
      if (!old || old.id !== repoId) return old;
      return updater(old);
    });
  };

  // Save/unsave works immediately for anonymous visitors via local-stack, and syncs to Supabase when authenticated
  const toggleBookmark = async (repo: Repository) => {
    const useCloudBookmarks = Boolean(user && supabase && !repo.id.startsWith('gh-'));

    if (!useCloudBookmarks) {
      const { saved } = toggleLocalBookmark(repo);
      updateRepoInCaches(repo.id, (item) => ({ ...item, is_bookmarked: saved }));
      recordAnonymousInteraction(repo, saved ? 'save' : 'unsave');
      toast({
        title: saved ? 'Saved to My Stack' : 'Removed from My Stack',
        description: repo.full_name,
        tone: saved ? 'success' : 'info',
      });
      await queryClient.invalidateQueries({ queryKey: ['stack'] });
      return;
    }

    const nextBookmarked = !repo.is_bookmarked;
    const prevFeed = queryClient.getQueriesData<InfiniteData<Repository[]>>({ queryKey: ['feed'] });
    const prevSearch = queryClient.getQueriesData({ queryKey: ['search-results'] });

    setBookmarkingIds((prev) => ({ ...prev, [repo.id]: true }));
    updateRepoInCaches(repo.id, (item) => ({ ...item, is_bookmarked: nextBookmarked }));

    try {
      if (nextBookmarked) {
        const { error } = await supabase!
          .from('bookmarks')
          .upsert({ user_id: user!.id, repository_id: repo.id }, { onConflict: 'user_id,repository_id' });
        if (error) throw error;
        await trackInteraction(repo, 'save');
        toast({ title: 'Saved to My Stack', description: repo.full_name, tone: 'success' });
      } else {
        const { error } = await supabase!
          .from('bookmarks')
          .delete()
          .eq('user_id', user!.id)
          .eq('repository_id', repo.id);
        if (error) throw error;
        await trackInteraction(repo, 'unsave');
        toast({ title: 'Removed from My Stack', description: repo.full_name, tone: 'info' });
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['stack'] }),
        queryClient.invalidateQueries({ queryKey: ['repo-detail', repo.owner, repo.name] }),
      ]);
    } catch (err) {
      for (const [key, data] of prevFeed) queryClient.setQueryData(key, data);
      for (const [key, data] of prevSearch) queryClient.setQueryData(key, data);
      toast({
        title: 'Could not update bookmark',
        description: err instanceof Error ? err.message : 'Reverted change. Please try again.',
        tone: 'error',
      });
    } finally {
      setBookmarkingIds((prev) => ({ ...prev, [repo.id]: false }));
    }
  };

  // Strictly non-optimistic GitHub Star: opens explicit explanation modal when unauthorized, never fakes star state
  const toggleGitHubStar = async (repo: Repository) => {
    if (!user || !supabase || repo.id.startsWith('gh-')) {
      setScopePromptRepo(repo);
      return;
    }

    setStarringIds((prev) => ({ ...prev, [repo.id]: true }));
    try {
      const res = await invokeEdgeFunction<{ starred: boolean; star_count: number }>('github-star', {
        method: 'POST',
        body: {
          repository_id: repo.id,
          action: repo.is_starred ? 'unstar' : 'star',
        },
      });

      updateRepoInCaches(repo.id, (item) => ({
        ...item,
        is_starred: res.starred,
        star_count: res.star_count,
      }));

      await trackInteraction(repo, res.starred ? 'star' : 'unstar');
      toast({
        title: res.starred ? 'Starred on GitHub' : 'Removed GitHub star',
        description: `${repo.full_name} (${res.star_count.toLocaleString()} stars)`,
        tone: 'success',
      });

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['stack'] }),
        queryClient.invalidateQueries({ queryKey: ['repo-detail', repo.owner, repo.name] }),
      ]);
    } catch (err) {
      if (err instanceof EdgeFunctionError && (err.code === 'INSUFFICIENT_SCOPE' || err.code === 'TOKEN_EXPIRED')) {
        setScopePromptRepo(repo);
      } else {
        toast({
          title: 'GitHub star failed',
          description: err instanceof Error ? err.message : 'Could not reach GitHub.',
          tone: 'error',
        });
      }
    } finally {
      setStarringIds((prev) => ({ ...prev, [repo.id]: false }));
    }
  };

  const copyCloneCommand = async (repo: Repository) => {
    const cmd = `git clone https://github.com/${repo.owner}/${repo.name}.git`;
    await navigator.clipboard.writeText(cmd);
    await trackInteraction(repo, 'clone_copy');
    toast({ title: 'Clone command copied', description: cmd, tone: 'success' });
  };

  // Hide works immediately for both anonymous (local telemetry) and authenticated users
  const hideRepository = async (repo: Repository, reason: 'hide' | 'not_interested' = 'not_interested') => {
    if (!user || !supabase || repo.id.startsWith('gh-')) {
      recordAnonymousInteraction(repo, reason);
      updateRepoInCaches(repo.id, () => null);
      toast({
        title: 'Hidden from your feed',
        description: `We'll show fewer projects like ${repo.full_name}.`,
        tone: 'info',
      });
      return;
    }

    const prevFeed = queryClient.getQueriesData<InfiniteData<Repository[]>>({ queryKey: ['feed'] });
    updateRepoInCaches(repo.id, () => null);
    recordAnonymousInteraction(repo, reason);

    try {
      const { error } = await supabase.rpc('record_user_interaction', {
        p_repository_id: repo.id,
        p_interaction_type: reason,
      });
      if (error) throw error;
      toast({
        title: 'Hidden from your feed',
        description: `We'll show fewer projects like ${repo.full_name}.`,
        tone: 'info',
      });
    } catch (err) {
      for (const [key, data] of prevFeed) queryClient.setQueryData(key, data);
      toast({
        title: 'Could not hide repository',
        description: err instanceof Error ? err.message : 'Restored item to feed.',
        tone: 'error',
      });
    }
  };

  const grantStarPermission = async () => {
    setScopePromptRepo(null);
    if (!isConfigured) return;
    await signInWithGitHub({ extraScopes: ['public_repo'] });
  };

  return {
    starringIds,
    bookmarkingIds,
    scopePromptRepo,
    setScopePromptRepo,
    grantStarPermission,
    toggleBookmark,
    toggleGitHubStar,
    copyCloneCommand,
    hideRepository,
    trackInteraction,
  };
}
