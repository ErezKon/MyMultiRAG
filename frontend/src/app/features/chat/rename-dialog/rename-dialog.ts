import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { type Observable, filter } from 'rxjs';

/** Backend limit for conversation titles. */
export const TITLE_MAX = 200;

export interface RenameDialogData {
    title: string;
}

/** Edits a conversation title; closes with the trimmed new title. Open with `renameConversation()`. */
@Component({
    selector: 'app-rename-dialog',
    imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, ReactiveFormsModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './rename-dialog.html',
    styleUrl: './rename-dialog.scss',
})
export class RenameDialog {
    private readonly ref = inject<MatDialogRef<RenameDialog, string>>(MatDialogRef);
    protected readonly max = TITLE_MAX;
    protected readonly title = new FormControl(inject<RenameDialogData>(MAT_DIALOG_DATA).title, {
        nonNullable: true,
        validators: [Validators.required, Validators.maxLength(TITLE_MAX), Validators.pattern(/\S/)],
    });
    protected readonly form = new FormGroup({ title: this.title });

    protected save(): void {
        if (this.title.invalid) {
            this.title.markAsTouched();
            return;
        }
        this.ref.close(this.title.value.trim());
    }
}

/** Opens the rename dialog; emits the new title only when it was saved and changed. */
export function renameConversation(dialog: MatDialog, current: string): Observable<string> {
    return dialog
        .open<RenameDialog, RenameDialogData, string>(RenameDialog, { data: { title: current }, width: '440px', maxWidth: '95vw' })
        .afterClosed()
        .pipe(
            filter((title): title is string => typeof title === 'string' && title.length > 0),
            filter((title) => title !== current),
        );
}
