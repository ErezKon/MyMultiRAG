import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, input, linkedSignal, output, signal, untracked, viewChild } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { ModelOption, Provider } from '../../../core/models';
import { filterProviders, formatPrice } from '../model-format';

/**
 * Searchable model select, grouped by provider, with price and capabilities. Closed, the field shows
 * the selected model's label. Opening it clears the text, so every model is listed; typing filters
 * by label or id; closing it without a choice brings the label back.
 */
@Component({
    selector: 'app-model-picker',
    imports: [MatAutocompleteModule, MatFormFieldModule, MatIconModule, MatInputModule, MatTooltipModule, ReactiveFormsModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './model-picker.html',
    styleUrl: './model-picker.scss',
})
export class ModelPicker {
    /** `null` while loading. */
    readonly providers = input<Provider[] | null>(null);
    /** Id of the selected model. */
    readonly model = input<string | null>(null);

    readonly modelChange = output<string>();

    /** The shown selection: ahead of `model()` between a choice and the parent's update. */
    private readonly current = linkedSignal(() => this.model());
    private readonly labels = computed(
        () => new Map(this.providers()?.flatMap((p) => p.models.map((m) => [m.id, m.label] as const)) ?? []),
    );
    private readonly box = viewChild.required<ElementRef<HTMLInputElement>>('box');

    /** Holds a model id (shown as its label) or the text being typed. */
    protected readonly control = new FormControl('', { nonNullable: true });
    protected readonly query = signal('');
    protected readonly groups = computed(() => filterProviders(this.providers() ?? [], this.query()));
    protected readonly noProviders = computed(() => this.providers()?.length === 0);

    protected readonly price = formatPrice;
    protected readonly display = (value: string | null): string => this.labels().get(value ?? '') ?? value ?? '';

    constructor() {
        effect(() => {
            const usable = !!this.providers()?.length;
            this.current();
            untracked(() => {
                if (usable) this.control.enable();
                else this.control.disable();
                this.restore();
            });
        });
    }

    protected onOpened(): void {
        // Opened by typing: the text is already a filter, keep it.
        if (this.box().nativeElement.value === this.display(this.current())) this.control.setValue('');
    }

    protected onTyped(): void {
        this.query.set(this.box().nativeElement.value);
    }

    protected onSelected(id: string): void {
        if (id === this.current()) return;
        this.current.set(id);
        this.modelChange.emit(id);
    }

    protected onClosed(): void {
        this.restore();
        // Still focused: select the label, so typing starts a new search instead of extending it.
        // Material writes the text in a microtask; this one runs right after it.
        const box = this.box().nativeElement;
        void Promise.resolve().then(() => {
            if (box.ownerDocument.activeElement === box) box.select();
        });
    }

    protected badges(model: ModelOption): string[] {
        const badges: string[] = [];
        if (model.reasoning) badges.push('Reasoning');
        if (model.input.image) badges.push('Image');
        if (model.input.pdf) badges.push('PDF');
        if (model.webSearch) badges.push('Web');
        return badges;
    }

    /** Show the selected model and drop the filter. */
    private restore(): void {
        this.query.set('');
        this.control.setValue(this.current() ?? '');
    }
}
