import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Sparkles } from 'lucide-react';
import { ONBOARDING_CATEGORIES } from '@/lib/constants';
import {
  getAnonymousPreferredTechnologies,
  setAnonymousPreferredTechnologies,
} from '@/lib/anonymous-telemetry';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { cn } from '@/lib/cn';

export function OnboardingPage() {
  const { user, profile, refreshProfile } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [selected, setSelected] = useState<string[]>(() =>
    profile?.preferred_technologies?.length ? profile.preferred_technologies : getAnonymousPreferredTechnologies(),
  );
  const [saving, setSaving] = useState(false);

  const toggleCategory = (cat: string) => {
    setSelected((prev) => (prev.includes(cat) ? prev.filter((item) => item !== cat) : [...prev, cat]));
  };

  const handleSave = async (skip = false) => {
    const nextTags = skip ? [] : selected;
    setAnonymousPreferredTechnologies(nextTags);

    if (!supabase || !user) {
      toast({
        title: skip ? 'Preferences skipped' : 'Discovery feed personalized',
        description: skip
          ? 'You can update your stack interests anytime on Discover or Settings.'
          : `Selected ${nextTags.length} interest(s) locally.`,
        tone: 'success',
      });
      navigate('/discover', { replace: true });
      return;
    }

    setSaving(true);
    try {
      const { error } = await supabase.rpc('save_user_interests', {
        p_technologies: nextTags,
        p_mark_onboarding_complete: true,
      });
      if (error) throw error;
      await refreshProfile();
      toast({
        title: skip ? 'Preferences skipped' : 'Discovery feed personalized',
        description: skip ? 'You can update your interests anytime in Settings.' : `Selected ${selected.length} interest(s).`,
        tone: 'success',
      });
      navigate('/discover', { replace: true });
    } catch (err) {
      toast({
        title: 'Could not save preferences',
        description: err instanceof Error ? err.message : 'Please try again.',
        tone: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--bg-primary)] px-4 py-12">
      <Card className="max-w-2xl w-full p-6 sm:p-8">
        <div className="flex items-center gap-2 text-xs font-medium text-[var(--accent)]">
          <Sparkles className="h-4 w-4" />
          <span>Personalize Committer</span>
        </div>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">What technologies do you explore?</h1>
        <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
          Pick the languages and ecosystems you care about. Committer uses these to tune your initial For You feed
          while still surfacing fresh independent projects.
        </p>

        <div className="mt-6 flex flex-wrap gap-2">
          {ONBOARDING_CATEGORIES.map((category) => {
            const active = selected.includes(category);
            return (
              <button
                key={category}
                type="button"
                onClick={() => toggleCategory(category)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs sm:text-sm font-medium transition-colors cursor-pointer capitalize',
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]',
                )}
              >
                {active && <Check className="h-3.5 w-3.5" />}
                {category}
              </button>
            );
          })}
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 pt-5 border-t border-[var(--border-subtle)]">
          <Button variant="ghost" onClick={() => handleSave(true)} disabled={saving}>
            Skip for now
          </Button>
          <div className="flex items-center gap-3">
            <span className="text-xs text-[var(--text-muted)]">{selected.length} selected</span>
            <Button variant="primary" loading={saving} onClick={() => handleSave(false)}>
              Continue to Feed
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
