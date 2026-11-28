import { useMemo, useState } from 'react';
import { Boxes, Code2, Globe, Package, Server, Terminal } from 'lucide-react';
import { buildWebsiteScreenshotUrl, classifyRepoArchetype } from '@/lib/github-utils';
import { cn } from '@/lib/cn';
import type { RepoArchetype, Repository } from '@/types/domain';

interface RepoPreviewProps {
  repo: Pick<
    Repository,
    | 'owner'
    | 'name'
    | 'description'
    | 'topics'
    | 'preview_image'
    | 'readme_images'
    | 'install_commands'
    | 'code_snippet'
    | 'primary_language'
    | 'website_url'
    | 'archetype'
  >;
  compact?: boolean;
  className?: string;
}

const ARCHETYPE_LABELS: Record<RepoArchetype, { label: string; icon: typeof Terminal }> = {
  cli: { label: 'CLI', icon: Terminal },
  web_app: { label: 'Web App', icon: Globe },
  library: { label: 'Library', icon: Package },
  self_hosted: { label: 'Self-Hosted', icon: Server },
  dev_utility: { label: 'Utility', icon: Boxes },
};

export function RepoPreview({ repo, compact = false, className }: RepoPreviewProps) {
  const archetype =
    repo.archetype ||
    classifyRepoArchetype({
      topics: repo.topics,
      description: repo.description,
      websiteUrl: repo.website_url,
      primaryLanguage: repo.primary_language,
    });

  const imageCandidates = useMemo(() => {
    const list: string[] = [];
    // Prioritize website screenshot for web apps / self-hosted apps when https URL is present
    if ((archetype === 'web_app' || archetype === 'self_hosted') && repo.website_url) {
      const shot = buildWebsiteScreenshotUrl(repo.website_url);
      if (shot) list.push(shot);
    }
    if (repo.preview_image && !list.includes(repo.preview_image)) {
      list.push(repo.preview_image);
    }
    for (const img of repo.readme_images || []) {
      if (img && !list.includes(img)) list.push(img);
    }
    // Fall back to website screenshot if no README images were extracted
    if (archetype !== 'web_app' && archetype !== 'self_hosted' && repo.website_url) {
      const shot = buildWebsiteScreenshotUrl(repo.website_url);
      if (shot && !list.includes(shot)) list.push(shot);
    }
    return list;
  }, [archetype, repo.preview_image, repo.readme_images, repo.website_url]);

  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const activeImage = imageCandidates.find((url) => !failedUrls[url]);
  const meta = ARCHETYPE_LABELS[archetype];
  const ArchetypeIcon = meta.icon;

  // Tiers 1–3: Website screenshot, README screenshot, or repository image asset
  if (activeImage) {
    return (
      <div
        className={cn(
          'relative overflow-hidden bg-[var(--terminal-bg)] border-b border-[var(--border-subtle)]',
          compact ? 'h-44' : 'h-56 sm:h-64',
          className,
        )}
      >
        <img
          src={activeImage}
          alt={`${repo.owner}/${repo.name} preview`}
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrls((prev) => ({ ...prev, [activeImage]: true }))}
          className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.015]"
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/65 via-black/20 to-transparent" />
        <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-md border border-white/10 bg-black/65 backdrop-blur-sm px-2 py-0.5 text-[11px] font-medium text-zinc-200">
          <ArchetypeIcon className="h-3 w-3 text-[var(--accent)]" />
          {meta.label}
        </span>
      </div>
    );
  }

  // Tier 4 & 5: For libraries with a real code snippet, showcase code first; otherwise dark terminal
  const installCommands = (repo.install_commands || []).filter(Boolean);
  const preferCode = archetype === 'library' && Boolean(repo.code_snippet);

  if (!preferCode && installCommands.length > 0) {
    return (
      <div
        data-testid="terminal-preview"
        className={cn(
          'flex flex-col justify-between overflow-hidden bg-[#0b0b0e] border-b border-[var(--border-subtle)] p-4 text-zinc-200',
          compact ? 'h-44' : 'h-56 sm:h-64',
          className,
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] pb-2.5">
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="h-2 w-2 rounded-full bg-zinc-700" />
            <span className="h-2 w-2 rounded-full bg-zinc-700" />
            <span className="h-2 w-2 rounded-full bg-zinc-700" />
          </div>
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-400 min-w-0">
            <ArchetypeIcon className="h-3 w-3 text-[var(--accent)] shrink-0" />
            <span className="truncate">
              {meta.label} · {repo.owner}/{repo.name}
            </span>
          </span>
        </div>

        <div className="my-auto space-y-1.5 font-mono text-xs leading-relaxed overflow-hidden">
          {installCommands.slice(0, 4).map((cmd, idx) => (
            <div key={idx} className="flex items-start gap-2 truncate">
              <span className="text-[var(--accent)] select-none">$</span>
              <span className="text-zinc-200 truncate">{cmd}</span>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-3 text-[11px] font-mono text-zinc-500">
          <span className="shrink-0">{repo.primary_language || 'Shell'}</span>
          <span className="truncate">github.com/{repo.owner}/{repo.name}</span>
        </div>
      </div>
    );
  }

  // Tier 5: Source code snippet preview
  const snippet =
    repo.code_snippet ||
    `// ${repo.owner}/${repo.name}\ngit clone https://github.com/${repo.owner}/${repo.name}.git`;

  return (
    <div
      data-testid="code-preview"
      className={cn(
        'flex flex-col justify-between overflow-hidden bg-[#0b0b0e] border-b border-[var(--border-subtle)] p-4 text-zinc-200',
        compact ? 'h-44' : 'h-56 sm:h-64',
        className,
      )}
    >
      <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-400">
          <Code2 className="h-3.5 w-3.5 text-[var(--accent)]" />
          {meta.label} · {repo.primary_language || 'Source'}
        </span>
        <span className="font-mono text-[11px] text-zinc-500">{repo.name}</span>
      </div>
      <pre className="my-auto overflow-hidden font-mono text-xs leading-relaxed text-zinc-300 whitespace-pre-wrap break-words">
        {snippet}
      </pre>
      {installCommands[0] && (
        <div className="pt-2 border-t border-white/[0.06] font-mono text-[11px] text-zinc-400 truncate">
          <span className="text-[var(--accent)]">$ </span>
          {installCommands[0]}
        </div>
      )}
    </div>
  );
}
