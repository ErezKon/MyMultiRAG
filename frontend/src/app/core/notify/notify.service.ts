import { Injectable, inject } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';

/** Thin wrapper over the Material snackbar so every feature shows messages the same way. */
@Injectable({ providedIn: 'root' })
export class NotifyService {
    private readonly snackBar = inject(MatSnackBar);

    error(message: string): void {
        this.snackBar.open(message, 'Dismiss', { duration: 8000, panelClass: 'app-snack-error' });
    }

    info(message: string): void {
        this.snackBar.open(message, undefined, { duration: 4000 });
    }
}
