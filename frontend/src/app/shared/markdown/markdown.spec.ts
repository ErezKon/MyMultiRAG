import { TestBed } from '@angular/core/testing';
import { MarkdownComponent } from './markdown';
import { renderMarkdown } from './markdown-renderer';

describe('renderMarkdown', () => {
    it('removes <script> payloads', () => {
        const html = renderMarkdown('Hello\n\n<script>alert("xss")</script>\n\nworld');
        expect(html).not.toContain('<script');
        expect(html).not.toContain('alert(');
        expect(html).toContain('Hello');
        expect(html).toContain('world');
    });

    it('strips event handlers and javascript: URLs', () => {
        const html = renderMarkdown('<img src="x" onerror="alert(1)"> [click](javascript:alert(1)) <a href="javascript:alert(2)">x</a>');
        expect(html).not.toMatch(/onerror/i);
        expect(html).not.toMatch(/javascript:/i);
    });

    it('opens links in a new tab with rel="noopener"', () => {
        const container = document.createElement('div');
        container.innerHTML = renderMarkdown('See [docs](https://example.com/a).');
        const link = container.querySelector('a')!;
        expect(link.getAttribute('href')).toBe('https://example.com/a');
        expect(link.getAttribute('target')).toBe('_blank');
        expect(link.getAttribute('rel')).toContain('noopener');
    });

    it('renders GFM tables and fenced code blocks', () => {
        const container = document.createElement('div');
        container.innerHTML = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst x = 1;\n```');
        expect(container.querySelectorAll('table td').length).toBe(2);
        const code = container.querySelector('pre code')!;
        expect(code.textContent).toContain('const x = 1;');
        expect(code.className).toContain('language-ts');
    });

    it('marks blocks dir="auto" for Hebrew/English text', () => {
        const container = document.createElement('div');
        container.innerHTML = renderMarkdown('שלום עולם\n\n- פריט\n- item');
        expect(container.querySelector('p')!.getAttribute('dir')).toBe('auto');
        expect(container.querySelector('li')!.getAttribute('dir')).toBe('auto');
        expect(container.textContent).toContain('שלום עולם');
    });

    it('returns an empty string for empty input', () => {
        expect(renderMarkdown('')).toBe('');
        expect(renderMarkdown(null)).toBe('');
    });
});

describe('MarkdownComponent', () => {
    it('renders sanitised markdown into the DOM', async () => {
        const fixture = TestBed.createComponent(MarkdownComponent);
        fixture.componentRef.setInput('content', '**bold** <script>window.__pwned = true</script>');
        await fixture.whenStable();
        const el = fixture.nativeElement as HTMLElement;
        expect(el.getAttribute('dir')).toBe('auto');
        expect(el.querySelector('strong')?.textContent).toBe('bold');
        expect(el.querySelector('script')).toBeNull();
        expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
    });
});
