import { useEffect, useRef } from 'react';
import { recordAnonymousInteraction } from '@/lib/anonymous-telemetry';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import type { Repository } from '@/types/domain';

export function useDwellTracker(
  repo: Pick<Repository, 'id' | 'primary_language' | 'topics'> | undefined,
  enabled = true,
) {
  const { user } = useAuth();
  const recordedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled || !repo?.id || recordedRef.current === repo.id) return;

    const timer = window.setTimeout(async () => {
      if (recordedRef.current === repo.id) return;
      recordedRef.current = repo.id;
      recordAnonymousInteraction(repo, 'view_dwell');

      if (user && supabase && !repo.id.startsWith('gh-')) {
        await supabase.rpc('record_user_interaction', {
          p_repository_id: repo.id,
          p_interaction_type: 'view_dwell',
        });
      }
    }, 6500);

    return () => window.clearTimeout(timer);
  }, [enabled, repo, user]);
}
