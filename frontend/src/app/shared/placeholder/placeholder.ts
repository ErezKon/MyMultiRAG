import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/** Temporary page body for features built in later phases. */
@Component({
    selector: 'app-placeholder',
    imports: [MatIconModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './placeholder.html',
    styleUrl: './placeholder.scss',
})
export class Placeholder {
    readonly icon = input('construction');
    readonly title = input.required<string>();
    readonly text = input('Coming soon.');
}
