import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { RepoPreview } from '@/components/repo/RepoPreview';

describe('RepoPreview 5-tier archetype hierarchy', () => {
  it('prioritizes website screenshot for web_app and cascades through README image to terminal on error', () => {
    render(
      <RepoPreview
        repo={{
          owner: 'acme',
          name: 'studio',
          description: 'Web studio',
          topics: ['react', 'webapp'],
          archetype: 'web_app',
          website_url: 'https://studio.example.com',
          preview_image: 'https://example.com/readme-shot.png',
          readme_images: [],
          install_commands: ['git clone https://github.com/acme/studio.git', 'cd studio', 'npm install'],
          code_snippet: null,
          primary_language: 'TypeScript',
        }}
      />,
    );

    const img1 = screen.getByAltText('acme/studio preview');
    expect(img1.getAttribute('src')).toContain('api.microlink.io');
    fireEvent.error(img1);

    const img2 = screen.getByAltText('acme/studio preview');
    expect(img2.getAttribute('src')).toBe('https://example.com/readme-shot.png');
    fireEvent.error(img2);

    expect(screen.getByTestId('terminal-preview')).toBeInTheDocument();
    expect(screen.getByText('npm install')).toBeInTheDocument();
  });

  it('prefers code snippet presentation for library archetype', () => {
    render(
      <RepoPreview
        repo={{
          owner: 'acme',
          name: 'zod-kit',
          description: 'Validation library',
          topics: ['library', 'typescript'],
          archetype: 'library',
          preview_image: null,
          readme_images: [],
          install_commands: ['git clone https://github.com/acme/zod-kit.git', 'npm install zod-kit'],
          code_snippet: 'export const schema = createSchema();',
          primary_language: 'TypeScript',
          website_url: null,
        }}
      />,
    );

    expect(screen.getByTestId('code-preview')).toBeInTheDocument();
    expect(screen.getByText(/export const schema/)).toBeInTheDocument();
  });
});
