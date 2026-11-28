import type { StackCollection, StackRepository } from '@/types/domain';

export const STARTER_COLLECTION_NAMES = [
  'Daily Tools',
  'Interesting Libraries',
  'Future Projects',
  'Learning Resources',
  'Infrastructure',
  'Experiments',
] as const;

export type StackGrouping = 'none' | 'language' | 'topic' | 'collection';

export function groupStackRepositories(
  repos: StackRepository[],
  grouping: StackGrouping,
  collections: StackCollection[],
): Array<{ groupKey: string; label: string; items: StackRepository[] }> {
  if (grouping === 'none') {
    return [{ groupKey: 'all', label: 'All Saved Repositories', items: repos }];
  }

  const map = new Map<string, StackRepository[]>();

  if (grouping === 'collection') {
    const colNames = new Map(collections.map((c) => [c.id, c.name]));
    for (const repo of repos) {
      const label = repo.collection_id ? colNames.get(repo.collection_id) || 'Uncategorized' : 'Uncategorized';
      const arr = map.get(label) || [];
      arr.push(repo);
      map.set(label, arr);
    }
  } else if (grouping === 'language') {
    for (const repo of repos) {
      const label = repo.primary_language || 'Other';
      const arr = map.get(label) || [];
      arr.push(repo);
      map.set(label, arr);
    }
  } else if (grouping === 'topic') {
    for (const repo of repos) {
      const topics = repo.topics && repo.topics.length > 0 ? repo.topics.slice(0, 2) : ['untagged'];
      for (const t of topics) {
        const label = `#${t}`;
        const arr = map.get(label) || [];
        arr.push(repo);
        map.set(label, arr);
      }
    }
  }

  return Array.from(map.entries())
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([label, items]) => ({ groupKey: label, label, items }));
}

export function exportStackAsJson(repos: StackRepository[], collections: StackCollection[]): string {
  const colNames = new Map(collections.map((c) => [c.id, c.name]));
  return JSON.stringify(
    {
      exported_at: new Date().toISOString(),
      source: 'Committer My Stack',
      count: repos.length,
      collections: collections.map((c) => ({
        name: c.name,
        color: c.color,
        sort_order: c.sort_order,
      })),
      repositories: repos.map((r) => ({
        github_repository_id: r.github_repository_id,
        owner: r.owner,
        name: r.name,
        full_name: r.full_name,
        owner_avatar_url: r.owner_avatar_url || null,
        github_url: r.github_url,
        website_url: r.website_url,
        clone_command: `git clone https://github.com/${r.owner}/${r.name}.git`,
        primary_language: r.primary_language,
        topics: r.topics,
        star_count: r.star_count,
        fork_count: r.fork_count,
        open_issues_count: r.open_issues_count ?? 0,
        license_name: r.license_name,
        default_branch: r.default_branch,
        collection: r.collection_id ? colNames.get(r.collection_id) || null : null,
        availability_status: r.availability_status,
        saved_at: r.saved_at,
        description: r.editorial_summary || r.description,
      })),
    },
    null,
    2,
  );
}

export function exportStackAsMarkdown(repos: StackRepository[], collections: StackCollection[]): string {
  const colNames = new Map(collections.map((c) => [c.id, c.name]));
  const lines = [
    '# My Committer Stack',
    '',
    `Exported ${new Date().toISOString().slice(0, 10)} · ${repos.length} repositories`,
    '',
  ];

  for (const r of repos) {
    const col = r.collection_id ? colNames.get(r.collection_id) : null;
    lines.push(`## [${r.full_name}](${r.github_url})`);
    if (r.editorial_summary || r.description) {
      lines.push('', r.editorial_summary || r.description || '');
    }
    lines.push(
      '',
      `- **Language:** ${r.primary_language || 'N/A'} | **Stars:** ${r.star_count.toLocaleString()}${col ? ` | **Collection:** ${col}` : ''}`,
      `- **Clone:** \`git clone https://github.com/${r.owner}/${r.name}.git\``,
    );
    if (r.website_url) lines.push(`- **Live Demo:** ${r.website_url}`);
    lines.push('');
  }

  return lines.join('\n');
}
