import { DOCUMENT } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import type { Gapi, GoogleAccountsOAuth2, GoogleNamespace, GooglePicker } from './google-types';

export const GSI_CLIENT_SRC = 'https://accounts.google.com/gsi/client';
export const GAPI_SRC = 'https://apis.google.com/js/api.js';

/** What the Drive import needs: the GIS token client factory and the Picker classes. */
export interface DrivePickerApis {
    oauth2: GoogleAccountsOAuth2;
    picker: GooglePicker;
}

type GoogleWindow = Window & { google?: GoogleNamespace; gapi?: Gapi };

/**
 * Loads Google's browser scripts on demand (one `<script>` per URL, shared promise).
 * All Google script loading lives here.
 */
@Injectable({ providedIn: 'root' })
export class GoogleApisService {
    private readonly document = inject(DOCUMENT);
    private readonly scripts = new Map<string, Promise<void>>();
    private pickerLib?: Promise<void>;

    /** Google Identity Services (sign-in button and the OAuth token client). */
    async loadIdentity(): Promise<GoogleNamespace> {
        await this.loadScript(GSI_CLIENT_SRC);
        const google = this.window()?.google;
        if (!google?.accounts?.id) throw new Error('Google Identity Services did not initialise');
        return google;
    }

    /** GIS (`accounts.oauth2`) plus `gapi` with the `picker` library, loaded in parallel. */
    async loadDrivePicker(): Promise<DrivePickerApis> {
        await Promise.all([this.loadIdentity(), this.loadPickerLibrary()]);
        const google = this.window()?.google;
        if (!google?.accounts.oauth2 || !google.picker) throw new Error('Google Picker did not initialise');
        return { oauth2: google.accounts.oauth2, picker: google.picker };
    }

    /** Append `<script async src>` once; a failed load is forgotten so it can be retried. */
    loadScript(src: string): Promise<void> {
        let pending = this.scripts.get(src);
        if (!pending) {
            pending = new Promise<void>((resolve, reject) => {
                const script = this.document.createElement('script');
                script.src = src;
                script.async = true;
                script.defer = true;
                script.onload = () => resolve();
                script.onerror = () => {
                    script.remove();
                    this.scripts.delete(src);
                    reject(new Error(`Could not load ${src}`));
                };
                this.document.head.appendChild(script);
            });
            this.scripts.set(src, pending);
        }
        return pending;
    }

    /** `api.js` then `gapi.load('picker')`; a failure is forgotten so the next call retries. */
    private loadPickerLibrary(): Promise<void> {
        if (!this.pickerLib) {
            this.pickerLib = this.loadScript(GAPI_SRC)
                .then(
                    () =>
                        new Promise<void>((resolve, reject) => {
                            const gapi = this.window()?.gapi;
                            if (!gapi) {
                                reject(new Error('gapi did not initialise'));
                                return;
                            }
                            gapi.load('picker', {
                                callback: () => resolve(),
                                onerror: () => reject(new Error('Could not load the Google Picker')),
                                timeout: 20_000,
                                ontimeout: () => reject(new Error('Loading the Google Picker timed out')),
                            });
                        }),
                )
                .catch((err: unknown) => {
                    this.pickerLib = undefined;
                    throw err;
                });
        }
        return this.pickerLib;
    }

    private window(): GoogleWindow | null {
        return this.document.defaultView as GoogleWindow | null;
    }
}
