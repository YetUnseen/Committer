import { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { AuthProvider } from '@/contexts/AuthContext';
import { ToastProvider } from '@/components/ui/Toast';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { AppShell } from '@/components/layout/AppShell';

const LandingPage = lazy(() => import('@/pages/LandingPage').then((m) => ({ default: m.LandingPage })));
const AuthCallbackPage = lazy(() => import('@/pages/AuthCallbackPage').then((m) => ({ default: m.AuthCallbackPage })));
const OnboardingPage = lazy(() => import('@/pages/OnboardingPage').then((m) => ({ default: m.OnboardingPage })));
const DiscoverPage = lazy(() => import('@/pages/DiscoverPage').then((m) => ({ default: m.DiscoverPage })));
const SearchPage = lazy(() => import('@/pages/SearchPage').then((m) => ({ default: m.SearchPage })));
const RepoDetailPage = lazy(() => import('@/pages/RepoDetailPage').then((m) => ({ default: m.RepoDetailPage })));
const StackPage = lazy(() => import('@/pages/StackPage').then((m) => ({ default: m.StackPage })));
const SubmitPage = lazy(() => import('@/pages/SubmitPage').then((m) => ({ default: m.SubmitPage })));
const CreatorPage = lazy(() => import('@/pages/CreatorPage').then((m) => ({ default: m.CreatorPage })));
const ProfilePage = lazy(() => import('@/pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const PublicProfilePage = lazy(() => import('@/pages/PublicProfilePage').then((m) => ({ default: m.PublicProfilePage })));
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const AdminPage = lazy(() => import('@/pages/AdminPage').then((m) => ({ default: m.AdminPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function RouteLoader() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <Loader2 className="h-6 w-6 animate-spin text-[var(--accent)]" />
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <ToastProvider>
            <AuthProvider>
              <BrowserRouter>
                <Suspense fallback={<RouteLoader />}>
                  <Routes>
                    <Route path="/" element={<LandingPage />} />
                    <Route path="/auth/callback" element={<AuthCallbackPage />} />
                    <Route path="/onboarding" element={<OnboardingPage />} />
                    <Route
                      path="/discover"
                      element={
                        <AppShell>
                          <DiscoverPage />
                        </AppShell>
                      }
                    />
                    <Route
                      path="/search"
                      element={
                        <AppShell>
                          <SearchPage />
                        </AppShell>
                      }
                    />
                    <Route
                      path="/repo/:owner/:name"
                      element={
                        <AppShell>
                          <RepoDetailPage />
                        </AppShell>
                      }
                    />
                    <Route
                      path="/stack"
                      element={
                        <AppShell>
                          <StackPage />
                        </AppShell>
                      }
                    />
                    <Route
                      path="/submit"
                      element={
                        <AppShell>
                          <SubmitPage />
                        </AppShell>
                      }
                    />
                    <Route
                      path="/creator"
                      element={
                        <AppShell>
                          <CreatorPage />
                        </AppShell>
                      }
                    />
                    <Route
                      path="/profile"
                      element={
                        <AppShell>
                          <ProfilePage />
                        </AppShell>
                      }
                    />
                    <Route
                      path="/u/:username"
                      element={
                        <AppShell>
                          <PublicProfilePage />
                        </AppShell>
                      }
                    />
                    <Route
                      path="/profile/:username"
                      element={
                        <AppShell>
                          <PublicProfilePage />
                        </AppShell>
                      }
                    />
                    <Route
                      path="/settings"
                      element={
                        <AppShell>
                          <SettingsPage />
                        </AppShell>
                      }
                    />
                    <Route
                      path="/admin"
                      element={
                        <AppShell>
                          <AdminPage />
                        </AppShell>
                      }
                    />
                    <Route path="*" element={<Navigate to="/discover" replace />} />
                  </Routes>
                </Suspense>
              </BrowserRouter>
            </AuthProvider>
          </ToastProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
