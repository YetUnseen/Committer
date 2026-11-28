import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ReadmeRenderer } from '@/components/repo/ReadmeRenderer';

describe('ReadmeRenderer sanitization & link/asset resolution', () => {
  it('blocks unsafe scripts, inline handlers, and javascript: links while resolving relative images and docs', () => {
    const maliciousMd = `
# Safe Title

[Unsafe Link](javascript:alert(1))
[Jump](#safe-title)
[Guide](./docs/GUIDE.md)

<script>window.__xss = true;</script>
<img src="x" onerror="window.__xssImg = true" />

![Architecture](./docs/arch.png)
`;
    const { container } = render(
      <ReadmeRenderer markdown={maliciousMd} owner="acme" name="widget" defaultBranch="main" />,
    );

    expect(screen.getByRole('heading', { name: 'Safe Title' })).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();

    const unsafeLink = screen.getByText('Unsafe Link');
    expect(unsafeLink.getAttribute('href')).toBeNull();

    const jumpLink = screen.getByText('Jump');
    expect(jumpLink.getAttribute('href')).toBe('#safe-title');

    const guideLink = screen.getByText('Guide');
    expect(guideLink.getAttribute('href')).toBe('https://github.com/acme/widget/blob/main/docs/GUIDE.md');

    const img = screen.getByAltText('Architecture');
    expect(img.getAttribute('src')).toBe('https://raw.githubusercontent.com/acme/widget/main/docs/arch.png');
  });

  it('renders unavailable state gracefully when markdown is empty', () => {
    render(<ReadmeRenderer markdown={null} owner="acme" name="empty" defaultBranch="main" />);
    expect(screen.getByText(/README content is currently unavailable/i)).toBeInTheDocument();
  });
});
