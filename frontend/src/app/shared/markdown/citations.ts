/**
 * Citation linking for rendered answers: `[3]`, `[1, 2]` and `[1][4]` in the text become small
 * superscript links (`<a href="#source-3" data-cite="3">3</a>`) to the matching source chip.
 * Runs on the HTML produced by `marked` **before** DOMPurify (see `renderMarkdown`), so the
 * sanitiser still has the last word. Text inside `code`, `pre` and existing links is left alone.
 */

/** `[n]` or `[n, m, …]` with 1–3 digit numbers. */
const CITATION = /\[(\d{1,3}(?:\s*,\s*\d{1,3})*)\]/g;

/** Elements whose text must not be rewritten. */
const SKIP = new Set(['CODE', 'PRE', 'A', 'SCRIPT', 'STYLE']);

/** Replace citation markers in every text node under `root` whose number is in `known`. */
export function linkCitations(root: Node, known: ReadonlySet<number>): void {
    if (known.size === 0) return;
    const doc = root.ownerDocument ?? (root as Document);
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const targets: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node as Text;
        CITATION.lastIndex = 0;
        if (!insideSkipped(text, root) && CITATION.test(text.data)) targets.push(text);
    }
    for (const text of targets) replaceInTextNode(text, known, doc);
}

/** String form of `linkCitations` for HTML that is not yet in the DOM (parsed inertly). */
export function linkCitationsInHtml(html: string, known: ReadonlySet<number>): string {
    if (known.size === 0 || !html) return html;
    // <template> content is inert: nothing in it loads or runs while we rewrite it.
    const template = document.createElement('template');
    template.innerHTML = html;
    linkCitations(template.content, known);
    return template.innerHTML;
}

function insideSkipped(node: Node, root: Node): boolean {
    for (let el = node.parentNode; el && el !== root; el = el.parentNode) {
        if (SKIP.has((el as Element).tagName)) return true;
    }
    return false;
}

function replaceInTextNode(text: Text, known: ReadonlySet<number>, doc: Document): void {
    const source = text.data;
    const fragment = doc.createDocumentFragment();
    let last = 0;
    let changed = false;
    CITATION.lastIndex = 0;
    for (let match = CITATION.exec(source); match; match = CITATION.exec(source)) {
        const numbers = match[1].split(',').map((n) => Number(n.trim()));
        if (!numbers.some((n) => known.has(n))) continue;
        changed = true;
        fragment.append(source.slice(last, match.index), citationElement(numbers, known, doc));
        last = match.index + match[0].length;
    }
    if (!changed) return;
    fragment.append(source.slice(last));
    text.replaceWith(fragment);
}

function citationElement(numbers: number[], known: ReadonlySet<number>, doc: Document): HTMLElement {
    const sup = doc.createElement('sup');
    sup.className = 'citation';
    numbers.forEach((n, i) => {
        if (i > 0) sup.append(',');
        if (known.has(n)) {
            const link = doc.createElement('a');
            link.setAttribute('href', `#source-${n}`);
            link.dataset['cite'] = String(n);
            link.className = 'cite-link';
            link.textContent = String(n);
            sup.append(link);
        } else {
            sup.append(String(n));
        }
    });
    return sup;
}
