import { describe, expect, it } from 'vitest';
import { renderInlineMarkdown } from '../src/components/MarkdownEditor';

describe('renderInlineMarkdown', () => {
  it('does not corrupt apostrophes or URL fragments into #tag spans', () => {
    const out = renderInlineMarkdown(
      "Don't break `code #tag` or [link](https://example.com#sec) with #realTag [p. 4]",
    );
    expect(out).toContain('Don&#39;t');
    expect(out).not.toContain('<span class="wiki">#39</span>');
    expect(out).toContain('<code>code #tag</code>');
    expect(out).toContain('href="https://example.com#sec"');
    expect(out).toContain('<span class="wiki">#realTag</span>');
    expect(out).toContain('data-page="4"');
  });
});
