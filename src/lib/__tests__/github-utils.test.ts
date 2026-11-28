import { describe, expect, it } from 'vitest';
import {
  buildWebsiteScreenshotUrl,
  classifyRepoArchetype,
  evaluateRepositoryQuality,
  extractCodeSnippet,
  extractFeatureHighlights,
  extractInstallCommands,
  extractReadmeAssets,
  parseGitHubUrl,
  resolveGitHubAssetUrl,
  resolveGitHubLinkUrl,
  validatePublicHttpUrl,
} from '../github-utils';

describe('parseGitHubUrl', () => {
  it('parses standard, .git, shorthand, and subpath GitHub URLs', () => {
    expect(parseGitHubUrl('https://github.com/vercel/next.js')).toEqual({
      owner: 'vercel',
      name: 'next.js',
      canonicalUrl: 'https://github.com/vercel/next.js',
    });

    expect(parseGitHubUrl('https://github.com/rust-lang/rust.git/')).toEqual({
      owner: 'rust-lang',
      name: 'rust',
      canonicalUrl: 'https://github.com/rust-lang/rust',
    });

    expect(parseGitHubUrl('github.com/tailwindlabs/tailwindcss/tree/main/packages')).toEqual({
      owner: 'tailwindlabs',
      name: 'tailwindcss',
      canonicalUrl: 'https://github.com/tailwindlabs/tailwindcss',
    });

    expect(parseGitHubUrl('cli/cli')).toEqual({
      owner: 'cli',
      name: 'cli',
      canonicalUrl: 'https://github.com/cli/cli',
    });
  });

  it('rejects non-GitHub hosts, reserved paths, traversal, and malformed inputs', () => {
    expect(parseGitHubUrl('https://gitlab.com/org/repo')).toBeNull();
    expect(parseGitHubUrl('https://github.com/settings/profile')).toBeNull();
    expect(parseGitHubUrl('https://github.com/only-owner')).toBeNull();
    expect(parseGitHubUrl('https://github.com/../etc')).toBeNull();
    expect(parseGitHubUrl('not a url')).toBeNull();
  });
});

describe('validatePublicHttpUrl & buildWebsiteScreenshotUrl (SSRF defense)', () => {
  it('accepts valid public https/http URLs and rejects private/loopback/credentialed URLs', () => {
    expect(validatePublicHttpUrl('https://committer.dev/demo')).toBe('https://committer.dev/demo');
    expect(validatePublicHttpUrl('http://localhost:3000')).toBeNull();
    expect(validatePublicHttpUrl('http://127.0.0.1:8080')).toBeNull();
    expect(validatePublicHttpUrl('http://169.254.169.254/latest/meta-data')).toBeNull();
    expect(validatePublicHttpUrl('http://10.0.0.5/admin')).toBeNull();
    expect(validatePublicHttpUrl('http://192.168.1.1')).toBeNull();
    expect(validatePublicHttpUrl('https://user:pass@example.com')).toBeNull();
    expect(validatePublicHttpUrl('javascript:alert(1)')).toBeNull();
  });

  it('generates screenshot URL only for valid public https URLs', () => {
    expect(buildWebsiteScreenshotUrl('https://raycast.com')).toContain('api.microlink.io');
    expect(buildWebsiteScreenshotUrl('http://127.0.0.1:8080')).toBeNull();
    expect(buildWebsiteScreenshotUrl('http://example.com')).toBeNull();
  });
});

describe('README asset and link resolution', () => {
  it('resolves relative images to raw.githubusercontent.com and blocks path traversal', () => {
    expect(resolveGitHubAssetUrl('./docs/arch.png', 'acme', 'tool', 'main')).toBe(
      'https://raw.githubusercontent.com/acme/tool/main/docs/arch.png',
    );
    expect(resolveGitHubAssetUrl('../../secret.png', 'acme', 'tool', 'main')).toBeNull();
    expect(resolveGitHubAssetUrl('javascript:alert(1)', 'acme', 'tool', 'main')).toBeNull();
  });

  it('resolves relative doc links to GitHub blob URLs and preserves #anchors', () => {
    expect(resolveGitHubLinkUrl('#installation', 'acme', 'tool', 'main')).toBe('#installation');
    expect(resolveGitHubLinkUrl('./docs/guide.md#usage', 'acme', 'tool', 'main')).toBe(
      'https://github.com/acme/tool/blob/main/docs/guide.md#usage',
    );
    expect(resolveGitHubLinkUrl('javascript:alert(1)', 'acme', 'tool', 'main')).toBeNull();
  });

  it('filters CI and shields badges when extracting README screenshots', () => {
    const md = `
![Build](https://img.shields.io/github/actions/workflow/status/acme/tool/ci.yml)
![Screenshot](./docs/screenshot.png)
<img src="assets/demo-ui.webp" alt="UI" />
`;
    expect(extractReadmeAssets(md, 'acme', 'tool', 'main')).toEqual([
      'https://raw.githubusercontent.com/acme/tool/main/docs/screenshot.png',
      'https://raw.githubusercontent.com/acme/tool/main/assets/demo-ui.webp',
    ]);
  });
});

describe('extractInstallCommands, extractFeatureHighlights, extractCodeSnippet, classifyRepoArchetype', () => {
  it('extracts documented commands and never fabricates unsupported commands', () => {
    expect(extractInstallCommands('No code blocks here.', 'acme', 'plain-tool', {})).toEqual([
      'git clone https://github.com/acme/plain-tool.git',
      'cd plain-tool',
    ]);

    const cargoCmds = extractInstallCommands('No code block', 'acme', 'rust-cli', { hasCargoToml: true });
    expect(cargoCmds).toContain('cargo build --release');

    const npmCmds = extractInstallCommands('```bash\nnpm install my-lib\n```', 'acme', 'my-lib', {});
    expect(npmCmds).toContain('npm install my-lib');
  });

  it('extracts highlights, code snippets, and classifies repository archetypes accurately', () => {
    const md = `
## Features
- Zero-config terminal multiplexer written in Rust
- Sub-millisecond keybinding dispatch

\`\`\`rust
fn main() {
  println!("hello committer");
}
\`\`\`
`;
    expect(extractFeatureHighlights(md, 'desc', ['cli'])).toHaveLength(2);
    expect(extractCodeSnippet(md, 'Rust', 'acme', 'mux')).toContain('fn main()');
    expect(classifyRepoArchetype({ topics: ['cli', 'rust'], description: 'Terminal tool' })).toBe('cli');
    expect(classifyRepoArchetype({ topics: ['self-hosted', 'docker'], description: 'Homelab dashboard' })).toBe(
      'self_hosted',
    );
    expect(classifyRepoArchetype({ topics: ['library', 'typescript'], description: 'Type-safe SDK' })).toBe('library');
    expect(classifyRepoArchetype({ topics: ['react'], websiteUrl: 'https://app.example.com' })).toBe('web_app');
  });
});

describe('evaluateRepositoryQuality', () => {
  const validInput = {
    isPrivate: false,
    isArchived: false,
    sizeKb: 240,
    readmeContent:
      '# My Tool\n\nA fast developer utility.\n\n## Usage\n\n```bash\ncargo install my-tool\n```\n\nDetailed documentation explaining configuration and architecture.',
    lastCommitAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
    description: 'Fast CLI utility for inspecting local git repositories',
    topics: ['cli', 'rust', 'developer-tools'],
    licenseName: 'MIT',
    releaseCount: 2,
    isFork: false,
    forkAheadBy: null,
    owner: 'dev',
    name: 'my-tool',
  };

  it('approves high-quality active repositories regardless of star count', () => {
    const result = evaluateRepositoryQuality(validInput);
    expect(result.passed).toBe(true);
    expect(result.moderationStatus).toBe('approved');
    expect(result.qualityScore).toBeGreaterThanOrEqual(60);
  });

  it('rejects private, archived, empty, stale, spam, or trivial-fork repositories', () => {
    expect(evaluateRepositoryQuality({ ...validInput, isPrivate: true }).passed).toBe(false);
    expect(evaluateRepositoryQuality({ ...validInput, isArchived: true }).passed).toBe(false);
    expect(evaluateRepositoryQuality({ ...validInput, sizeKb: 0 }).passed).toBe(false);
    expect(evaluateRepositoryQuality({ ...validInput, readmeContent: 'hi' }).passed).toBe(false);
    expect(
      evaluateRepositoryQuality({
        ...validInput,
        lastCommitAt: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString(),
      }).passed,
    ).toBe(false);
    expect(evaluateRepositoryQuality({ ...validInput, description: 'Free Nitro airdrop bot' }).passed).toBe(false);
    expect(evaluateRepositoryQuality({ ...validInput, isFork: true, forkAheadBy: 1 }).passed).toBe(false);
  });

  it('flags forks with moderate divergence for review and approves substantially diverged forks', () => {
    const flagged = evaluateRepositoryQuality({ ...validInput, isFork: true, forkAheadBy: 5 });
    expect(flagged.passed).toBe(true);
    expect(flagged.moderationStatus).toBe('flagged');

    const approvedFork = evaluateRepositoryQuality({ ...validInput, isFork: true, forkAheadBy: 18 });
    expect(approvedFork.passed).toBe(true);
    expect(approvedFork.moderationStatus).toBe('approved');
  });
});
