import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  BarChart3,
  Bookmark,
  Compass,
  Hash,
  History,
  PlusSquare,
  Search,
  Settings,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { PROGRAMMING_LANGUAGES, ONBOARDING_CATEGORIES, formatCompactNumber } from '@/lib/constants';
import { searchCatalogRepositories } from '@/lib/repository-provider';
import { useAuth } from '@/contexts/AuthContext';
import { useRecentSearches } from '@/hooks/useRecentSearches';
import { cn } from '@/lib/cn';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

interface PaletteItem {
  id: string;
  label: string;
  sublabel?: string;
  kind: 'repo' | 'recent' | 'language' | 'topic' | 'nav';
  action: () => void;
}

export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const { recentSearches, addRecentSearch, clearRecentSearches } = useRecentSearches();

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setDebounced('');
    setActiveIndex(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(query.trim()), 250);
    return () => window.clearTimeout(id);
  }, [query]);

  const repoSuggestQuery = useQuery({
    queryKey: ['cmdk-repos', debounced],
    enabled: Boolean(open && debounced.length >= 2),
    queryFn: async ({ signal }) => {
      const { repos } = await searchCatalogRepositories({
        filters: {
          query: debounced,
          language: '',
          topic: '',
          owner: '',
          minStars: '',
          maxStars: '',
          submittedWithinDays: '',
          updatedWithinDays: '',
          hasDemo: false,
          activityLevel: '',
          sort: 'relevance',
        },
        userId: user?.id ?? null,
        signal,
      });
      return repos.slice(0, 6);
    },
  });

  const items = useMemo<PaletteItem[]>(() => {
    const list: PaletteItem[] = [];
    const q = query.trim().toLowerCase();

    if (q.length >= 1) {
      list.push({
        id: 'full-search',
        label: `Search all repositories for "${query.trim()}"`,
        sublabel: 'Open full search with filters',
        kind: 'nav',
        action: () => {
          addRecentSearch(query.trim());
          navigate(`/search?q=${encodeURIComponent(query.trim())}`);
          onClose();
        },
      });
    }

    for (const repo of repoSuggestQuery.data || []) {
      list.push({
        id: `repo-${repo.id}`,
        label: repo.full_name,
        sublabel: `${repo.primary_language || 'Code'} · ★ ${formatCompactNumber(repo.star_count)}`,
        kind: 'repo',
        action: () => {
          addRecentSearch(repo.full_name);
          navigate(`/repo/${repo.owner}/${repo.name}`);
          onClose();
        },
      });
    }

    if (!q && recentSearches.length > 0) {
      for (const term of recentSearches.slice(0, 4)) {
        list.push({
          id: `recent-${term}`,
          label: term,
          sublabel: 'Recent search',
          kind: 'recent',
          action: () => {
            navigate(`/search?q=${encodeURIComponent(term)}`);
            onClose();
          },
        });
      }
    }

    const matchingLangs = PROGRAMMING_LANGUAGES.filter((l) => !q || l.toLowerCase().includes(q)).slice(0, q ? 4 : 3);
    for (const lang of matchingLangs) {
      list.push({
        id: `lang-${lang}`,
        label: `Language: ${lang}`,
        sublabel: 'Filter repositories by language',
        kind: 'language',
        action: () => {
          navigate(`/search?language=${encodeURIComponent(lang)}`);
          onClose();
        },
      });
    }

    if (q) {
      const matchingTopics = ONBOARDING_CATEGORIES.filter((t) => t.includes(q)).slice(0, 3);
      for (const topic of matchingTopics) {
        list.push({
          id: `topic-${topic}`,
          label: `#${topic}`,
          sublabel: 'Explore topic',
          kind: 'topic',
          action: () => {
            navigate(`/search?topic=${encodeURIComponent(topic)}`);
            onClose();
          },
        });
      }
    }

    if (!q) {
      const navDestinations = [
        { id: 'nav-discover', label: 'Discover Feed', sublabel: 'For You, Fresh & Trending', path: '/discover' },
        { id: 'nav-stack', label: 'My Stack', sublabel: 'Collections & saved toolbox', path: '/stack' },
        { id: 'nav-submit', label: 'Submit Repository', sublabel: 'Add a GitHub project', path: '/submit' },
        { id: 'nav-creator', label: 'Creator Analytics', sublabel: 'Track repo exposure & saves', path: '/creator' },
        { id: 'nav-settings', label: 'Settings', sublabel: 'GitHub OAuth & preferences', path: '/settings' },
      ];
      for (const nav of navDestinations) {
        list.push({
          id: nav.id,
          label: nav.label,
          sublabel: nav.sublabel,
          kind: 'nav',
          action: () => {
            navigate(nav.path);
            onClose();
          },
        });
      }
    }

    return list;
  }, [addRecentSearch, navigate, onClose, query, recentSearches, repoSuggestQuery.data]);

  useEffect(() => {
    setActiveIndex(0);
  }, [items.length]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter' && items[activeIndex]) {
      e.preventDefault();
      items[activeIndex].action();
    }
  };

  const renderIcon = (kind: PaletteItem['kind'], id: string) => {
    if (kind === 'repo') return <Terminal className="h-4 w-4 text-[var(--accent)] shrink-0" />;
    if (kind === 'recent') return <History className="h-4 w-4 text-[var(--text-muted)] shrink-0" />;
    if (kind === 'topic' || kind === 'language') return <Hash className="h-4 w-4 text-[var(--text-secondary)] shrink-0" />;
    if (id === 'nav-stack') return <Bookmark className="h-4 w-4 text-[var(--text-secondary)] shrink-0" />;
    if (id === 'nav-submit') return <PlusSquare className="h-4 w-4 text-[var(--text-secondary)] shrink-0" />;
    if (id === 'nav-creator') return <BarChart3 className="h-4 w-4 text-[var(--text-secondary)] shrink-0" />;
    if (id === 'nav-settings') return <Settings className="h-4 w-4 text-[var(--text-secondary)] shrink-0" />;
    return <Compass className="h-4 w-4 text-[var(--text-secondary)] shrink-0" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette and instant search"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-[var(--border-hover)] bg-[var(--bg-card)] shadow-2xl overflow-hidden animate-fade-up"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] px-4 h-12">
          <Search className="h-4 w-4 text-[var(--text-muted)] shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search repositories, @owner, language, or jump to page..."
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            aria-label="Command palette search input"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            aria-label="Close search palette"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto py-2">
          {items.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-[var(--text-muted)]">No matching commands or repositories.</p>
          ) : (
            items.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.action}
                  className={cn(
                    'w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer',
                    selected ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]' : 'text-[var(--text-secondary)]',
                  )}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {renderIcon(item.kind, item.id)}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--text-primary)]">{item.label}</p>
                      {item.sublabel && <p className="truncate text-xs text-[var(--text-muted)]">{item.sublabel}</p>}
                    </div>
                  </div>
                  <ArrowRight className={cn('h-3.5 w-3.5 shrink-0', selected ? 'text-[var(--accent)]' : 'opacity-30')} />
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-4 py-2 text-[11px] text-[var(--text-muted)]">
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Open</span>
            <span>Esc Close</span>
          </div>
          {recentSearches.length > 0 && (
            <button
              type="button"
              onClick={clearRecentSearches}
              className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Trash2 className="h-3 w-3" />
              Clear history
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
