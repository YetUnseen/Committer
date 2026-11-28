import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, AlertCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';

export function AuthCallbackPage() {
  const { loading, user, isConfigured } = useAuth();
  const navigate = useNavigate();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get('error_description') || params.get('error');
    if (err) {
      setErrorMsg(err);
      return;
    }

    if (!isConfigured) {
      navigate('/discover', { replace: true });
      return;
    }

    if (loading) return;

    if (user) {
      navigate('/discover', { replace: true });
      return;
    }

    const timer = window.setTimeout(() => {
      navigate('/discover', { replace: true });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [isConfigured, loading, navigate, user]);

  if (errorMsg) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-primary)] p-6">
        <div className="max-w-md w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 text-center space-y-4">
          <AlertCircle className="h-8 w-8 text-red-400 mx-auto" />
          <h1 className="text-lg font-semibold">GitHub Authorization Failed</h1>
          <p className="text-sm text-[var(--text-secondary)]">{errorMsg}</p>
          <Button variant="primary" onClick={() => navigate('/discover')}>
            Return to Discover
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--bg-primary)] p-6 text-center">
      <Loader2 className="h-7 w-7 animate-spin text-[var(--accent)]" />
      <p className="mt-3 text-sm text-[var(--text-secondary)]">Completing optional GitHub connection...</p>
    </div>
  );
}
