import { TextFieldModule } from '@angular/cdk/text-field';
import { ChangeDetectionStrategy, Component, type ElementRef, computed, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NotifyService } from '../../../core/notify/notify.service';
import { extensionOf, validateFiles } from '../../agents/agent-files.util';
import { AttachmentChips } from '../attachment-chips/attachment-chips';

/** What the user sends: the question and, in an open chat, files. */
export interface ComposerMessage {
    text: string;
    files: File[];
}

/**
 * Message input: autosizing textarea (`dir="auto"`), Enter sends, Shift+Enter adds a line, and a
 * *Stop* button replaces *Send* while an answer streams. `warning` is shown above the input but
 * does not block sending; `disabledReason` does. In an open chat it also has a file picker (types the
 * model accepts) and a web-search toggle; the picked files show as chips above the text.
 */
@Component({
    selector: 'app-chat-composer',
    imports: [AttachmentChips, TextFieldModule, MatButtonModule, MatIconModule, MatTooltipModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './chat-composer.html',
    styleUrl: './chat-composer.scss',
})
export class ChatComposer {
    readonly streaming = input(false);
    /** When set, the input is disabled and this explains why. */
    readonly disabledReason = input<string | null>(null);
    /** Shown above the input without blocking it (e.g. "this agent has no ready documents"). */
    readonly warning = input<string | null>(null);
    readonly placeholder = input('Ask a question…');

    /** File types the model accepts; `null` = no attachments here (agent chat). */
    readonly attachmentsAllowed = input<{ image: boolean; pdf: boolean } | null>(null);
    /** Extensions the server accepts (lower-case, with the dot). */
    readonly extensions = input<readonly string[]>([]);
    readonly maxFiles = input(5);
    /** Per file. */
    readonly maxMb = input(10);
    /** Whether to offer the web-search toggle. */
    readonly webSearchAvailable = input(false);
    readonly webSearch = input(false);

    readonly send = output<ComposerMessage>();
    readonly webSearchChange = output<boolean>();
    readonly stop = output<void>();

    private readonly notify = inject(NotifyService);

    protected readonly text = signal('');
    protected readonly files = signal<File[]>([]);
    /** Extensions that can be attached now. */
    protected readonly accepted = computed(() => {
        const allowed = this.attachmentsAllowed();
        return this.extensions().filter((ext) => (ext === '.pdf' ? allowed?.pdf : allowed?.image));
    });
    protected readonly canSend = computed(
        () => !this.streaming() && !this.disabledReason() && this.text().trim().length > 0,
    );
    private readonly textarea = viewChild<ElementRef<HTMLTextAreaElement>>('box');

    constructor() {
        // Picked files do not follow the user into an agent chat.
        effect(() => {
            if (!this.attachmentsAllowed()) this.files.set([]);
        });
    }

    protected onFilesPicked(event: Event): void {
        const picker = event.target as HTMLInputElement;
        const { accepted, rejected } = validateFiles(Array.from(picker.files ?? []), {
            acceptedExtensions: this.accepted(),
            maxUploadMb: this.maxMb(),
        });
        picker.value = ''; // the same file can be picked again
        const free = Math.max(0, this.maxFiles() - this.files().length);
        const problems = rejected.map((r) => `${r.name}: ${r.reason}`);
        if (accepted.length > free) problems.push(`At most ${this.maxFiles()} files per message`);
        if (problems.length) this.notify.error(problems.join(' · '));
        this.files.update((list) => [...list, ...accepted.slice(0, free)]);
        this.focus();
    }

    protected removeFile(file: File): void {
        this.files.update((list) => list.filter((f) => f !== file));
    }

    protected onInput(event: Event): void {
        this.text.set((event.target as HTMLTextAreaElement).value);
    }

    protected onKeydown(event: KeyboardEvent): void {
        // Enter sends; Shift+Enter is a newline; Enter while an IME is composing is not a send.
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        this.submit();
    }

    protected submit(): void {
        if (!this.canSend()) return;
        // The model may have changed since the files were picked.
        const refused = this.files().filter((f) => !this.accepted().includes(extensionOf(f.name)));
        if (refused.length) {
            this.notify.error(`This model does not accept ${refused.map((f) => f.name).join(', ')}. Remove the file or choose another model.`);
            return;
        }
        this.send.emit({ text: this.text().trim(), files: this.files() });
        this.text.set('');
        this.files.set([]);
        const box = this.textarea()?.nativeElement;
        if (box) {
            box.value = '';
            box.focus();
        }
    }

    /** Put the cursor in the input (e.g. after "New chat"). */
    focus(): void {
        this.textarea()?.nativeElement.focus();
    }
}
