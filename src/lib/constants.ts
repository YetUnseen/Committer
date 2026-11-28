export const ONBOARDING_CATEGORIES = [
  'linux',
  'rust',
  'python',
  'javascript',
  'typescript',
  'go',
  'c',
  'c++',
  'cli',
  'developer tools',
  'self hosting',
  'artificial intelligence',
  'machine learning',
  'web development',
  'mobile development',
  'security',
  'databases',
  'infrastructure',
  'open source',
] as const;

export const PROGRAMMING_LANGUAGES = [
  'TypeScript',
  'Rust',
  'Go',
  'Python',
  'JavaScript',
  'C',
  'C++',
  'Zig',
  'Elixir',
  'Swift',
  'Kotlin',
  'Java',
  'Shell',
] as const;

export const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Rust: '#dea584',
  Go: '#00add8',
  Python: '#3572a5',
  C: '#555555',
  'C++': '#f34b7d',
  Zig: '#ec915c',
  Elixir: '#6e4a7e',
  Swift: '#f05138',
  Kotlin: '#a97bff',
  Java: '#b07219',
  Shell: '#89e051',
};

export function formatCompactNumber(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(num);
}

export function formatRelativeAge(isoDate: string | null | undefined): string {
  if (!isoDate) return 'recently';
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return 'recently';

  const diffSeconds = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSeconds < 60) return 'just now';
  const mins = Math.floor(diffSeconds / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}
