import {
  INTERACTION_WEIGHTS,
  updateAffinityScore,
  type UserAffinitySnapshot,
} from '@/lib/recommendations';
import type { InteractionType, Repository } from '@/types/domain';

export const ANON_TELEMETRY_STORAGE_KEY = 'committer_anon_telemetry_v1';
export const ANON_UPDATED_EVENT = 'committer:anon-updated';

const KNOWN_LANGUAGES = new Set([
  'rust',
  'typescript',
  'javascript',
  'python',
  'go',
  'c',
  'c++',
  'zig',
  'elixir',
  'swift',
  'kotlin',
  'java',
]);

export interface AnonymousTelemetryState {
  preferredTechnologies: string[];
  languages: Record<string, { score: number; updatedAt: string }>;
  topics: Record<string, { score: number; updatedAt: string }>;
  openedRepoIds: string[];
  dismissedRepoIds: string[];
  exposures: Record<string, { count: number; lastSeenAt: string }>;
}

const DEFAULT_TELEMETRY: AnonymousTelemetryState = {
  preferredTechnologies: [],
  languages: {},
  topics: {},
  openedRepoIds: [],
  dismissedRepoIds: [],
  exposures: {},
};

function notifyAnonUpdate() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ANON_UPDATED_EVENT));
  }
}

export function loadAnonymousTelemetry(): AnonymousTelemetryState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_TELEMETRY };
  }
  try {
    const raw = window.localStorage.getItem(ANON_TELEMETRY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TELEMETRY };
    const parsed = JSON.parse(raw) as Partial<AnonymousTelemetryState>;
    return {
      preferredTechnologies: Array.isArray(parsed.preferredTechnologies)
        ? parsed.preferredTechnologies.filter((t): t is string => typeof t === 'string')
        : [],
      languages: parsed.languages && typeof parsed.languages === 'object' ? parsed.languages : {},
      topics: parsed.topics && typeof parsed.topics === 'object' ? parsed.topics : {},
      openedRepoIds: Array.isArray(parsed.openedRepoIds) ? parsed.openedRepoIds : [],
      dismissedRepoIds: Array.isArray(parsed.dismissedRepoIds) ? parsed.dismissedRepoIds : [],
      exposures: parsed.exposures && typeof parsed.exposures === 'object' ? parsed.exposures : {},
    };
  } catch {
    return { ...DEFAULT_TELEMETRY };
  }
}

function saveAnonymousTelemetry(next: AnonymousTelemetryState) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(ANON_TELEMETRY_STORAGE_KEY, JSON.stringify(next));
    notifyAnonUpdate();
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function getAnonymousPreferredTechnologies(): string[] {
  return loadAnonymousTelemetry().preferredTechnologies;
}

export function setAnonymousPreferredTechnologies(tags: string[]): void {
  const state = loadAnonymousTelemetry();
  const normalized = Array.from(
    new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean)),
  ).slice(0, 20);
  const nowIso = new Date().toISOString();

  const nextLanguages = { ...state.languages };
  const nextTopics = { ...state.topics };

  for (const tag of normalized) {
    const prevTopic = nextTopics[tag]?.score ?? 0;
    nextTopics[tag] = {
      score: Math.max(prevTopic, 4.0),
      updatedAt: nowIso,
    };
    if (KNOWN_LANGUAGES.has(tag)) {
      const prevLang = nextLanguages[tag]?.score ?? 0;
      nextLanguages[tag] = {
        score: Math.max(prevLang, 4.5),
        updatedAt: nowIso,
      };
    }
  }

  saveAnonymousTelemetry({
    ...state,
    preferredTechnologies: normalized,
    languages: nextLanguages,
    topics: nextTopics,
  });
}

export function recordAnonymousInteraction(
  repo: Pick<Repository, 'id' | 'primary_language' | 'topics'>,
  interactionType: InteractionType,
): void {
  const weight = INTERACTION_WEIGHTS[interactionType];
  if (typeof weight !== 'number') return;

  const state = loadAnonymousTelemetry();
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  const nextLanguages = { ...state.languages };
  const langKey = (repo.primary_language || '').trim().toLowerCase();
  if (langKey) {
    const existing = nextLanguages[langKey];
    const nextScore = existing
      ? updateAffinityScore(existing.score, existing.updatedAt, weight * 0.7, nowMs)
      : Math.max(-8, Math.min(20, Number((weight * 0.7).toFixed(2))));
    nextLanguages[langKey] = { score: nextScore, updatedAt: nowIso };
  }

  const nextTopics = { ...state.topics };
  for (const rawTopic of repo.topics || []) {
    const tKey = rawTopic.trim().toLowerCase();
    if (!tKey) continue;
    const existing = nextTopics[tKey];
    const nextScore = existing
      ? updateAffinityScore(existing.score, existing.updatedAt, weight * 0.5, nowMs)
      : Math.max(-8, Math.min(20, Number((weight * 0.5).toFixed(2))));
    nextTopics[tKey] = { score: nextScore, updatedAt: nowIso };
  }

  let nextOpened = state.openedRepoIds;
  if (interactionType === 'readme_open' || interactionType === 'demo_open' || interactionType === 'view_dwell') {
    if (!nextOpened.includes(repo.id)) {
      nextOpened = [repo.id, ...nextOpened].slice(0, 100);
    }
  }

  let nextDismissed = state.dismissedRepoIds;
  if (interactionType === 'hide' || interactionType === 'not_interested') {
    if (!nextDismissed.includes(repo.id)) {
      nextDismissed = [repo.id, ...nextDismissed].slice(0, 200);
    }
  }

  saveAnonymousTelemetry({
    ...state,
    languages: nextLanguages,
    topics: nextTopics,
    openedRepoIds: nextOpened,
    dismissedRepoIds: nextDismissed,
  });
}

export function recordAnonymousImpressions(repoIds: string[]): void {
  if (repoIds.length === 0) return;
  const state = loadAnonymousTelemetry();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const nextExposures = { ...state.exposures };
  let changed = false;

  for (const id of repoIds.slice(0, 25)) {
    const existing = nextExposures[id];
    if (!existing) {
      nextExposures[id] = { count: 1, lastSeenAt: nowIso };
      changed = true;
      continue;
    }
    const elapsedHours = (nowMs - new Date(existing.lastSeenAt).getTime()) / 3_600_000;
    if (Number.isNaN(elapsedHours) || elapsedHours >= 6) {
      nextExposures[id] = { count: existing.count + 1, lastSeenAt: nowIso };
      changed = true;
    }
  }

  if (changed) {
    saveAnonymousTelemetry({ ...state, exposures: nextExposures });
  }
}

export function isRepoDismissedAnonymously(repoId: string): boolean {
  return loadAnonymousTelemetry().dismissedRepoIds.includes(repoId);
}

export function resetAnonymousDismissedRepos(): void {
  const state = loadAnonymousTelemetry();
  saveAnonymousTelemetry({ ...state, dismissedRepoIds: [] });
}

export function buildAnonymousAffinitySnapshot(savedStackRepos: Repository[] = []): UserAffinitySnapshot {
  const state = loadAnonymousTelemetry();
  const nowIso = new Date().toISOString();
  const languages = { ...state.languages };
  const topics = { ...state.topics };

  for (const tag of state.preferredTechnologies) {
    const normalized = tag.trim().toLowerCase();
    if (!normalized) continue;
    if (!topics[normalized]) {
      topics[normalized] = { score: 4.0, updatedAt: nowIso };
    }
    if (KNOWN_LANGUAGES.has(normalized) && !languages[normalized]) {
      languages[normalized] = { score: 4.5, updatedAt: nowIso };
    }
  }

  const stackLanguages = new Set<string>();
  const stackTopics = new Set<string>();
  for (const repo of savedStackRepos) {
    if (repo.primary_language) stackLanguages.add(repo.primary_language.toLowerCase());
    for (const t of repo.topics || []) {
      stackTopics.add(t.toLowerCase());
    }
  }

  const exposures: Record<string, number> = {};
  for (const [id, entry] of Object.entries(state.exposures)) {
    exposures[id] = entry.count;
  }

  return {
    languages,
    topics,
    stackLanguages,
    stackTopics,
    dismissedRepoIds: new Set(state.dismissedRepoIds),
    exposures,
  };
}
