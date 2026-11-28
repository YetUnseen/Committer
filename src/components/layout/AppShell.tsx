import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Bookmark,
  Compass,
  Download,
  Github,
  Keyboard,
  LogOut,
  Moon,
  PlusSquare,
  Search,
  Settings,
  ShieldAlert,
  Sun,
  Terminal,
  User,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { usePwaInstall } from '@/hooks/usePwaInstall';
import { Button } from '@/components/ui/Button';
import { CommandPalette } from '@/components/search/CommandPalette';
import { KeyboardShortcutsModal } from '@/components/ui/KeyboardShortcutsModal';
import { ConnectGitHubModal } from '@/components/auth/ConnectGitHubModal';
import { cn } from '@/lib/cn';

const NAV_ITEMS = [
  { to: '/discover', label: 'Discover', icon: Compass },
  { to: '/search', label: 'Search', icon: Search },
  { to: '/stack', label: 'My Stack', icon: Bookmark },
  { to: '/submit', label: 'Submit', icon: PlusSquare },
  { to: '/creator', label: 'Creator', icon: BarChart3 },
  { to: '/settings', label: 'Settings', icon: Settings },
];

const MOBILE_NAV_ITEMS = [
  { to: '/discover', label: 'Discover', icon: Compass },
  { to: '/search', label: 'Search', icon: Search },
  { to: '/stack', label: 'Stack', icon: Bookmark },
  { to: '/submit', label: 'Submit', icon: PlusSquare },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, profile, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const online = useOnlineStatus();
  const { canInstall, promptInstall } = usePwaInstall();
  const navigate = useNavigate();

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const gPressedRef = useRef(false);

  useEffect(() => {
    let gTimer: number | undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }

      const target = e.target as HTMLElement | null;
      const isEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isEditable || paletteOpen) return;

      if (e.key === '?' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'g' && !e.metaKey && !e.ctrlKey) {
        gPressedRef.current = true;
        window.clearTimeout(gTimer);
        gTimer = window.setTimeout(() => {
          gPressedRef.current = false;
        }, 900);
        return;
      }

      if (gPressedRef.current) {
        gPressedRef.current = false;
        window.clearTimeout(gTimer);
        if (key === 'd') navigate('/discover');
        else if (key === 's') navigate('/stack');
        else if (key === 'u') navigate('/submit');
        else if (key === 'c') navigate('/creator');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(gTimer);
    };
  }, [navigate, paletteOpen]);

  return (
    <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] flex flex-col md:flex-row">
      {/* Desktop Editorial Rail */}
      <aside className="hidden md:flex md:w-60 md:flex-col md:fixed md:inset-y-0 border-r border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
        <div className="flex h-14 items-center justify-between px-4 border-b border-[var(--border-subtle)]">
          <Link to="/" className="flex items-center gap-2.5 font-semibold tracking-tight text-[var(--text-primary)]">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent)] text-white">
              <Terminal className="h-3.5 w-3.5" />
            </span>
            <span className="text-[15px] font-semibold tracking-editorial">committer</span>
          </Link>
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
          >
            <Keyboard className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Instant Cmd+K Trigger */}
        <div className="px-3 pt-3">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="w-full flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-muted)] hover:border-[var(--border-hover)] hover:text-[var(--text-secondary)] transition-colors cursor-pointer"
            aria-label="Open quick search"
          >
            <span className="inline-flex items-center gap-2">
              <Search className="h-3.5 w-3.5" />
              Quick search...
            </span>
            <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
              ⌘K
            </kbd>
          </button>
        </div>

        <nav className="flex-1 px-3 py-3 space-y-0.5 overflow-y-auto" aria-label="Primary Navigation">
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors',
                  isActive
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]',
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}

          <NavLink
            to="/profile"
            className={({ isActive }) =>
              cn(
                'flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors',
                isActive
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]',
              )
            }
          >
            <User className="h-4 w-4 shrink-0" />
            <span>Profile</span>
          </NavLink>

          {profile?.role === 'admin' && (
            <NavLink
              to="/admin"
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors',
                  isActive
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]',
                )
              }
            >
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>Moderation</span>
            </NavLink>
          )}
        </nav>

        <div className="p-3 border-t border-[var(--border-subtle)] space-y-2.5">
          {canInstall && (
            <Button size="sm" variant="outline" className="w-full justify-start" onClick={promptInstall}>
              <Download className="h-3.5 w-3.5" />
              Install App
            </Button>
          )}

          <div className="flex items-center justify-between px-2">
            <span className="text-xs text-[var(--text-muted)]">Appearance</span>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </Button>
          </div>

          {user ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] p-2">
              <Link to="/profile" className="flex items-center gap-2 min-w-0">
                <img
                  src={profile?.avatar_url || `https://github.com/${profile?.github_username || 'ghost'}.png?size=64`}
                  alt={profile?.github_username || 'User'}
                  className="h-7 w-7 rounded-full border border-[var(--border-subtle)] shrink-0"
                />
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                    {profile?.display_name || profile?.github_username || 'Developer'}
                  </p>
                  <p className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                    @{profile?.github_username || 'github'}
                  </p>
                </div>
              </Link>
              <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" onClick={signOut} aria-label="Sign out">
                <LogOut className="h-3.5 w-3.5" />
              </Button>
            </div>
          ) : (
            <Button variant="outline" size="sm" className="w-full" onClick={() => setConnectModalOpen(true)}>
              <Github className="h-3.5 w-3.5" />
              Connect GitHub
            </Button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 md:pl-60 flex flex-col min-h-screen pb-20 md:pb-0">
        {/* Mobile Top Bar */}
        <header className="md:hidden sticky top-0 z-30 flex h-13 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]/95 backdrop-blur-md px-3.5 pt-safe">
          <Link to="/" className="flex items-center gap-2 font-semibold text-[var(--text-primary)] shrink-0">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent)] text-white">
              <Terminal className="h-3.5 w-3.5" />
            </span>
            <span className="text-sm font-semibold tracking-editorial">committer</span>
          </Link>

          <div className="flex items-center gap-1.5">
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open quick search"
            >
              <Search className="h-4 w-4" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            {user ? (
              <Link to="/profile" aria-label="Open profile">
                <img
                  src={profile?.avatar_url || `https://github.com/${profile?.github_username || 'ghost'}.png?size=64`}
                  alt={profile?.github_username || 'Profile'}
                  className="h-7 w-7 rounded-full border border-[var(--border-subtle)]"
                />
              </Link>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setConnectModalOpen(true)}>
                <Github className="h-3.5 w-3.5" />
                Connect
              </Button>
            )}
          </div>
        </header>

        {/* Offline Banner */}
        {!online && (
          <div className="flex items-center justify-center gap-2 bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-xs text-amber-300">
            <WifiOff className="h-3.5 w-3.5 shrink-0" />
            <span>You are offline. Saved My Stack and cached previews remain accessible.</span>
          </div>
        )}

        <main className="flex-1">{children}</main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)]/95 backdrop-blur-md pb-safe"
        aria-label="Mobile Navigation"
      >
        <div className="grid grid-cols-5 h-14">
          {MOBILE_NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors',
                  isActive ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]',
                )
              }
            >
              <Icon className="h-4 w-4" />
              <span>{label}</span>
            </NavLink>
          ))}
        </div>
      </nav>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      <KeyboardShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <ConnectGitHubModal
        open={connectModalOpen}
        reason="connect"
        onClose={() => setConnectModalOpen(false)}
      />
    </div>
  );
}
