import { linkCitationsInHtml } from './citations';
import { renderMarkdown } from './markdown-renderer';

/** Parse rendered HTML for assertions. */
function dom(html: string): HTMLElement {
    const div = document.createElement('div');
    div.innerHTML = html;
    return div;
}

const links = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLAnchorElement>('a[data-cite]'));

describe('citation linking', () => {
    it('turns [n] into a superscript link to the matching source', () => {
        const el = dom(renderMarkdown('The boiler was serviced on 14.03.2026 [1].', { citations: [1, 2] }));
        const [link] = links(el);
        expect(link.textContent).toBe('1');
        expect(link.getAttribute('href')).toBe('#source-1');
        expect(link.dataset['cite']).toBe('1');
        expect(link.parentElement?.tagName).toBe('SUP');
        expect(link.parentElement?.className).toBe('citation');
        // In-page link: not opened in a new tab.
        expect(link.hasAttribute('target')).toBe(false);
        expect(el.textContent?.trim()).toBe('The boiler was serviced on 14.03.2026 1.');
    });

    it('handles [1, 2], [1][3] and Hebrew text around the markers', () => {
        const el = dom(renderMarkdown('הדוד עבר טיפול [1, 2] ואז [1][3].', { citations: [1, 2, 3] }));
        expect(links(el).map((a) => a.textContent)).toEqual(['1', '2', '1', '3']);
        expect(el.querySelectorAll('sup.citation')).toHaveLength(3);
        expect(el.querySelector('p')?.getAttribute('dir')).toBe('auto');
    });

    it('leaves numbers without a source as plain text', () => {
        const el = dom(renderMarkdown('Known [2], unknown [7], mixed [2, 9].', { citations: [2] }));
        expect(links(el).map((a) => a.textContent)).toEqual(['2', '2']);
        expect(el.textContent).toContain('unknown [7]');
        expect(el.querySelectorAll('sup.citation')[1].textContent).toBe('2,9');
    });

    it('does nothing without sources', () => {
        expect(links(dom(renderMarkdown('Answer [1].')))).toHaveLength(0);
        expect(dom(renderMarkdown('Answer [1].')).textContent?.trim()).toBe('Answer [1].');
    });

    it('does not touch code, code blocks or existing links', () => {
        const md = 'Use `arr[1]` here.\n\n```\nx = list[1]\n```\n\n[see [1]](https://example.com) and [1]';
        const el = dom(renderMarkdown(md, { citations: [1] }));
        expect(el.querySelector('code')?.textContent).toBe('arr[1]');
        expect(el.querySelector('pre')?.textContent).toContain('list[1]');
        expect(links(el)).toHaveLength(1);
        const external = el.querySelector('a[href="https://example.com"]');
        expect(external?.getAttribute('target')).toBe('_blank');
    });

    it('keeps DOMPurify last: scripts and handlers next to citations are still removed', () => {
        const el = dom(renderMarkdown('<img src=x onerror="alert(1)"> [1] <script>alert(2)</script>', { citations: [1] }));
        expect(el.querySelector('script')).toBeNull();
        expect(el.querySelector('img')?.hasAttribute('onerror')).toBe(false);
        expect(links(el)).toHaveLength(1);
    });

    it('linkCitationsInHtml leaves the HTML unchanged when nothing matches', () => {
        expect(linkCitationsInHtml('<p>No markers</p>', new Set([1]))).toBe('<p>No markers</p>');
        expect(linkCitationsInHtml('', new Set([1]))).toBe('');
    });
});
