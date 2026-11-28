import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeHighlight from 'rehype-highlight';
import { resolveGitHubAssetUrl, resolveGitHubLinkUrl } from '@/lib/github-utils';

interface ReadmeRendererProps {
  markdown: string | null | undefined;
  owner: string;
  name: string;
  defaultBranch: string;
}

const sanitizeSchema = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    code: [...(defaultSchema.attributes?.code || []), 'className'],
    span: [...(defaultSchema.attributes?.span || []), 'className'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    a: ['href', 'title', 'target', 'rel'],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: ['http', 'https', 'mailto'],
    src: ['http', 'https'],
  },
};

export function ReadmeRenderer({ markdown, owner, name, defaultBranch }: ReadmeRendererProps) {
  if (!markdown || !markdown.trim()) {
    return (
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-6 text-center text-sm text-[var(--text-secondary)]">
        README content is currently unavailable for {owner}/{name}.
      </div>
    );
  }

  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeSanitize, sanitizeSchema], rehypeHighlight]}
        components={{
          a: ({ href, children, ...props }) => {
            const safeHref = href ? resolveGitHubLinkUrl(href, owner, name, defaultBranch) : undefined;
            const isAnchor = Boolean(safeHref?.startsWith('#'));
            return (
              <a
                href={safeHref || undefined}
                target={isAnchor ? undefined : '_blank'}
                rel={isAnchor ? undefined : 'noopener noreferrer'}
                {...props}
              >
                {children}
              </a>
            );
          },
          img: ({ src, alt, ...props }) => {
            const safeSrc = src ? resolveGitHubAssetUrl(src, owner, name, defaultBranch) : undefined;
            if (!safeSrc) return null;
            return (
              <img
                src={safeSrc}
                alt={alt || `${name} image`}
                loading="lazy"
                decoding="async"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = 'none';
                }}
                {...props}
              />
            );
          },
        }}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
