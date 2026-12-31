import { TextFieldModule } from '@angular/cdk/text-field';
import { ChangeDetectionStrategy, Component, type ElementRef, computed, input, output, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';

/**
 * Message input: autosizing textarea (`dir="auto"`), Enter sends, Shift+Enter adds a line, and a
 * *Stop* button replaces *Send* while an answer streams. `warning` is shown above the input but
 * does not block sending; `disabledReason` does.
 */
@Component({
    selector: 'app-chat-composer',
    imports: [TextFieldModule, MatButtonModule, MatIconModule, MatTooltipModule],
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

    readonly send = output<string>();
    readonly stop = output<void>();

    protected readonly text = signal('');
    protected readonly canSend = computed(
        () => !this.streaming() && !this.disabledReason() && this.text().trim().length > 0,
    );
    private readonly textarea = viewChild<ElementRef<HTMLTextAreaElement>>('box');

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
        this.send.emit(this.text().trim());
        this.text.set('');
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
