import type { InteractionType, Repository } from '@/types/domain';

export const INTERACTION_WEIGHTS: Record<InteractionType, number> = {
  star: 3.0,
  save: 2.5,
  demo_open: 2.0,
  readme_open: 1.5,
  clone_copy: 1.5,
  view_dwell: 1.0,
  unstar: -0.5,
  unsave: -0.5,
  skip: -0.5,
  not_interested: -2.5,
  hide: -3.0,
};

export interface UserAffinitySnapshot {
  languages: Record<string, { score: number; updatedAt: string }>;
  topics: Record<string, { score: number; updatedAt: string }>;
  stackLanguages: Set<string>;
  stackTopics: Set<string>;
  dismissedRepoIds: Set<string>;
  exposures: Record<string, number>;
}

export function applyTimeDecay(score: number, updatedAtIso: string, nowMs = Date.now(), halfLifeDays = 30): number {
  const updatedMs = new Date(updatedAtIso).getTime();
  if (Number.isNaN(updatedMs)) return score;
  const elapsedDays = Math.max(0, (nowMs - updatedMs) / (1000 * 60 * 60 * 24));
  return score * Math.exp(-elapsedDays / halfLifeDays);
}

export function updateAffinityScore(currentScore: number, updatedAtIso: string, delta: number, nowMs = Date.now()): number {
  const decayed = applyTimeDecay(currentScore, updatedAtIso, nowMs);
  return Math.max(-8, Math.min(20, Number((decayed + delta).toFixed(2))));
}

export interface ScoredRepository {
  repo: Repository;
  score: number;
  reason: string;
}

export function explainRecommendation(signals: {
  stackSimilarity: number;
  langAffinity: number;
  topicAffinity: number;
  matchedTopic: string | null;
  starGrowth7d: number;
  recentEngagement: number;
  primaryLanguage: string | null;
  topics: string[];
  starCount: number;
}): string {
  if (signals.stackSimilarity >= 4) return 'Similar to projects in your stack';
  if (signals.langAffinity >= 2 && signals.primaryLanguage) return `Because you explore ${signals.primaryLanguage}`;
  if (signals.topicAffinity >= 1.5 && signals.matchedTopic) return `Because you follow #${signals.matchedTopic}`;
  if (signals.starGrowth7d >= 10) return 'Recently gaining traction';
  if (signals.recentEngagement >= 5 && signals.topics.length > 0) return `Popular in ${signals.topics[0]}`;
  if (signals.starCount < 100) return 'New and worth discovering';
  return 'High quality open source release';
}

export function scoreAndDiversifyFeed(
  repositories: Repository[],
  affinity: UserAffinitySnapshot,
  nowMs = Date.now(),
): ScoredRepository[] {
  const scored: ScoredRepository[] = [];

  for (const repo of repositories) {
    if (affinity.dismissedRepoIds.has(repo.id)) continue;

    const langKey = (repo.primary_language || '').toLowerCase();
    const langEntry = langKey ? affinity.languages[langKey] : undefined;
    const langAffinity = langEntry ? applyTimeDecay(langEntry.score, langEntry.updatedAt, nowMs) : 0;

    let topicAffinity = 0;
    let matchedTopic: string | null = null;
    let bestTopicScore = 0;

    for (const rawTopic of repo.topics || []) {
      const t = rawTopic.toLowerCase();
      const entry = affinity.topics[t];
      if (entry) {
        const decayed = applyTimeDecay(entry.score, entry.updatedAt, nowMs);
        topicAffinity += decayed;
        if (decayed > bestTopicScore) {
          bestTopicScore = decayed;
          matchedTopic = t;
        }
      }
    }

    let stackSimilarity = 0;
    if (langKey && affinity.stackLanguages.has(langKey)) stackSimilarity += 3.2;
    if ((repo.topics || []).some((t) => affinity.stackTopics.has(t.toLowerCase()))) stackSimilarity += 2.8;

    const submittedMs = new Date(repo.submitted_at).getTime();
    const ageDays = Number.isNaN(submittedMs) ? 30 : Math.max(0, (nowMs - submittedMs) / (1000 * 60 * 60 * 24));
    const freshnessScore = 15 * Math.exp(-ageDays / 21);

    const starGrowth = Math.max(0, repo.star_growth_7d || 0);
    const impressions = Math.min(affinity.exposures[repo.id] || 0, 5);
    const exposurePenalty = impressions * 3.5;

    const score =
      langAffinity * 2.2 +
      topicAffinity * 1.4 +
      stackSimilarity +
      freshnessScore +
      repo.quality_score * 0.35 +
      Math.min(starGrowth, 200) * 0.12 -
      exposurePenalty;

    const reason = explainRecommendation({
      stackSimilarity,
      langAffinity,
      topicAffinity,
      matchedTopic,
      starGrowth7d: starGrowth,
      recentEngagement: 0,
      primaryLanguage: repo.primary_language,
      topics: repo.topics || [],
      starCount: repo.star_count,
    });

    scored.push({ repo: { ...repo, feed_reason: reason }, score, reason });
  }

  // Apply category diversity penalty so one language cannot crowd consecutive top slots
  const langCounts: Record<string, number> = {};
  const diversified = scored
    .sort((a, b) => b.score - a.score)
    .map((item) => {
      const lang = item.repo.primary_language || 'Other';
      const seenCount = langCounts[lang] || 0;
      langCounts[lang] = seenCount + 1;
      return {
        ...item,
        score: item.score - seenCount * 2.5,
      };
    })
    .sort((a, b) => b.score - a.score);

  // Interleave ~20% fresh exploration (<100 stars) every 5th slot without duplicates
  const freshPool = diversified.filter((item) => item.repo.star_count < 100);
  const mainPool = diversified.filter((item) => item.repo.star_count >= 100 || !freshPool.includes(item));
  const used = new Set<string>();
  const result: ScoredRepository[] = [];

  let mIdx = 0;
  let fIdx = 0;
  const targetLen = diversified.length;

  while (result.length < targetLen && (mIdx < mainPool.length || fIdx < freshPool.length)) {
    const slot = result.length + 1;
    if (slot % 5 === 0 && fIdx < freshPool.length) {
      const cand = freshPool[fIdx++];
      if (!used.has(cand.repo.id)) {
        used.add(cand.repo.id);
        result.push(cand);
        continue;
      }
    }

    if (mIdx < mainPool.length) {
      const cand = mainPool[mIdx++];
      if (!used.has(cand.repo.id)) {
        used.add(cand.repo.id);
        result.push(cand);
      }
    } else if (fIdx < freshPool.length) {
      const cand = freshPool[fIdx++];
      if (!used.has(cand.repo.id)) {
        used.add(cand.repo.id);
        result.push(cand);
      }
    }
  }

  return result;
}
