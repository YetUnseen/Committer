import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { invokeEdgeFunction, supabase } from '@/lib/supabase';
import { env, isSupabaseConfigured } from '@/lib/env';
import type { GitHubConnectionStatus, Profile } from '@/types/domain';

interface AuthContextValue {
  isConfigured: boolean;
  loading: boolean;
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  githubConnection: GitHubConnectionStatus;
  signInWithGitHub: (options?: { extraScopes?: string[]; redirectPath?: string }) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshGitHubStatus: () => Promise<void>;
  disconnectGitHub: () => Promise<void>;
}

const defaultConnection: GitHubConnectionStatus = {
  connected: false,
  scopes: [],
  github_login: null,
  has_star_scope: false,
  updated_at: null,
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [initializing, setInitializing] = useState<boolean>(isSupabaseConfigured);
  const [profileLoading, setProfileLoading] = useState<boolean>(false);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [githubConnection, setGitHubConnection] = useState<GitHubConnectionStatus>(defaultConnection);
  const syncedTokenRef = useRef<string | null>(null);

  const fetchProfile = useCallback(async (userId: string) => {
    if (!supabase) return;
    const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
    if (!error && data) {
      setProfile(data as Profile);
    }
  }, []);

  const refreshGitHubStatus = useCallback(async () => {
    if (!supabase) return;
    try {
      const status = await invokeEdgeFunction<GitHubConnectionStatus>('github-auth-sync', { method: 'GET' });
      setGitHubConnection(status);
    } catch {
      // Keep current connection state if edge function is temporarily unreachable
    }
  }, []);

  const syncProviderToken = useCallback(
    async (providerToken: string, userId: string) => {
      if (!providerToken || syncedTokenRef.current === providerToken) return;
      syncedTokenRef.current = providerToken;
      try {
        const res = await invokeEdgeFunction<GitHubConnectionStatus>('github-auth-sync', {
          method: 'POST',
          body: { provider_token: providerToken },
        });
        setGitHubConnection(res);
        await fetchProfile(userId);
      } catch {
        syncedTokenRef.current = null;
      }
    },
    [fetchProfile],
  );

  useEffect(() => {
    if (!supabase) {
      setInitializing(false);
      return;
    }

    let mounted = true;

    const hydrateUserSession = async (nextSession: Session | null) => {
      if (!nextSession?.user) {
        if (mounted) {
          setProfile(null);
          setGitHubConnection(defaultConnection);
          setProfileLoading(false);
        }
        return;
      }

      if (mounted) setProfileLoading(true);
      try {
        if (nextSession.provider_token) {
          await syncProviderToken(nextSession.provider_token, nextSession.user.id);
        }
        await Promise.all([fetchProfile(nextSession.user.id), refreshGitHubStatus()]);
      } finally {
        if (mounted) setProfileLoading(false);
      }
    };

    supabase.auth.getSession().then(async ({ data }) => {
      if (!mounted) return;
      const currentSession = data.session;
      setSession(currentSession);
      await hydrateUserSession(currentSession);
      if (mounted) setInitializing(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange(async (event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);

      if (event === 'SIGNED_OUT' || !nextSession?.user) {
        syncedTokenRef.current = null;
        await hydrateUserSession(null);
        return;
      }

      await hydrateUserSession(nextSession);
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [fetchProfile, refreshGitHubStatus, syncProviderToken]);

  const signInWithGitHub = useCallback(
    async ({ extraScopes = [], redirectPath = '/auth/callback' }: { extraScopes?: string[]; redirectPath?: string } = {}) => {
      if (!supabase) {
        throw new Error('Supabase is not configured. Check ENVIRONMENT.md to connect GitHub OAuth.');
      }

      // Minimum necessary default scopes; request public_repo incrementally only when starring
      const baseScopes = ['read:user', 'user:email', ...extraScopes];
      const uniqueScopes = Array.from(new Set(baseScopes)).join(' ');

      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'github',
        options: {
          scopes: uniqueScopes,
          redirectTo: `${env.appUrl}${redirectPath}`,
        },
      });
      if (error) throw error;
    },
    [],
  );

  const signOut = useCallback(async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
    setGitHubConnection(defaultConnection);
  }, []);

  const disconnectGitHub = useCallback(async () => {
    await invokeEdgeFunction('github-auth-sync', { method: 'DELETE' });
    setGitHubConnection(defaultConnection);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (session?.user) {
      await fetchProfile(session.user.id);
    }
  }, [fetchProfile, session]);

  return (
    <AuthContext.Provider
      value={{
        isConfigured: isSupabaseConfigured,
        loading: initializing || profileLoading,
        user: session?.user ?? null,
        session,
        profile,
        githubConnection,
        signInWithGitHub,
        signOut,
        refreshProfile,
        refreshGitHubStatus,
        disconnectGitHub,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
