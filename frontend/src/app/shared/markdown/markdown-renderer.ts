import DOMPurify from 'dompurify';
import { Marked } from 'marked';
import { linkCitationsInHtml } from './citations';

/**
 * Markdown → sanitised HTML (A7): `marked` (GFM: tables, fenced code, line breaks) then DOMPurify.
 * Links open in a new tab with `rel="noopener noreferrer"`; every block gets `dir="auto"` so Hebrew
 * and English paragraphs each take their own direction.
 */
const marked = new Marked({ gfm: true, breaks: true, async: false });

let purifier: ReturnType<typeof DOMPurify> | null = null;

/** A private DOMPurify instance, so its hooks do not affect other users of the library. */
function getPurifier(): ReturnType<typeof DOMPurify> {
    if (purifier) return purifier;
    const instance = DOMPurify(window);
    instance.addHook('afterSanitizeAttributes', (node) => {
        // In-page links (citations: `#source-n`) stay in the tab; everything else opens a new one.
        if (node.tagName === 'A' && node.hasAttribute('href') && !node.getAttribute('href')!.startsWith('#')) {
            node.setAttribute('target', '_blank');
            node.setAttribute('rel', 'noopener noreferrer');
        }
        if (BIDI_BLOCKS.has(node.tagName)) node.setAttribute('dir', 'auto');
    });
    purifier = instance;
    return instance;
}

/** Blocks whose text direction should follow their own content (code blocks stay LTR via CSS). */
const BIDI_BLOCKS = new Set(['P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TD', 'TH']);

export interface RenderOptions {
    /** Source numbers that exist; `[n]` markers for them become citation links. */
    citations?: readonly number[];
}

/** Render untrusted markdown to HTML that is safe to put into `innerHTML`. */
export function renderMarkdown(source: string | null | undefined, options: RenderOptions = {}): string {
    if (!source) return '';
    let html: string;
    try {
        html = marked.parse(source) as string;
    } catch {
        html = `<pre>${escapeHtml(source)}</pre>`;
    }
    if (options.citations?.length) html = linkCitationsInHtml(html, new Set(options.citations));
    // DOMPurify stays last: nothing is added to the HTML after sanitising.
    return getPurifier().sanitize(html, {
        ADD_ATTR: ['target'],
        FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select'],
        FORBID_ATTR: ['style'],
    });
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
