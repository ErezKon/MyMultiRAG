import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, inject, input } from '@angular/core';
import { DomSanitizer, type SafeHtml } from '@angular/platform-browser';
import { renderMarkdown } from './markdown-renderer';

/**
 * Renders markdown (agent answers, document text). The HTML is sanitised by DOMPurify in
 * `renderMarkdown` before it is trusted, so `bypassSecurityTrustHtml` never sees raw input.
 */
@Component({
    selector: 'app-markdown',
    changeDetection: ChangeDetectionStrategy.OnPush,
    encapsulation: ViewEncapsulation.None,
    host: { class: 'app-markdown', dir: 'auto' },
    templateUrl: './markdown.html',
    styleUrl: './markdown.scss',
})
export class MarkdownComponent {
    private readonly sanitizer = inject(DomSanitizer);

    /** Markdown source. */
    readonly content = input<string | null | undefined>('');
    /** Source numbers that exist; `[n]` markers for them are rendered as citation links. */
    readonly citations = input<readonly number[]>([]);

    protected readonly html = computed<SafeHtml>(() =>
        this.sanitizer.bypassSecurityTrustHtml(renderMarkdown(this.content(), { citations: this.citations() })),
    );
}
