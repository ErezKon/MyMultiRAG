import { Injectable, inject } from '@angular/core';
import type { DriveFileRef, PublicConfig } from '../models';
import { GoogleApisService } from './google-apis.service';
import type { GoogleAccountsOAuth2, GooglePicker, PickerResponse } from './google-types';

/** Per-file access to the files the user picks; nothing else in the Drive is visible to the app. */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

/** What `POST /api/agents/:id/files/drive` needs. */
export interface DrivePickResult {
    accessToken: string;
    files: DriveFileRef[];
}

/** Refresh the in-memory token this long before Google says it expires. */
const TOKEN_MARGIN_MS = 60_000;

/**
 * Google Drive import in the browser: a short-lived `drive.file` access token from the GIS token
 * client, then the Google Picker (Drive view with folder navigation, multi-select). The token is
 * only kept in memory, for reuse until shortly before it expires; it is never stored.
 */
@Injectable({ providedIn: 'root' })
export class DrivePickerService {
    private readonly google = inject(GoogleApisService);
    private token: { value: string; expiresAt: number; clientId: string } | null = null;

    /** Start loading the Google scripts early, so the click → popup path stays a user gesture. */
    preload(): void {
        this.google.loadDrivePicker().catch(() => undefined);
    }

    /**
     * Ask for a token (consent popup when needed), show the Picker and resolve with the picked
     * files, or `null` when the user closed the popup or the Picker without choosing anything.
     * @throws Error when the scripts cannot load or Google reports an error.
     */
    async pick(config: PublicConfig): Promise<DrivePickResult | null> {
        const apis = await this.google.loadDrivePicker();
        const accessToken = await this.accessToken(apis.oauth2, config.googleClientId);
        if (accessToken === null) return null;
        const files = await showPicker(apis.picker, accessToken, config);
        return files.length > 0 ? { accessToken, files } : null;
    }

    private accessToken(oauth2: GoogleAccountsOAuth2, clientId: string): Promise<string | null> {
        const cached = this.token;
        if (cached && cached.clientId === clientId && cached.expiresAt - TOKEN_MARGIN_MS > Date.now()) {
            return Promise.resolve(cached.value);
        }
        return new Promise<string | null>((resolve, reject) => {
            const client = oauth2.initTokenClient({
                client_id: clientId,
                scope: DRIVE_SCOPE,
                callback: (response) => {
                    if (response.error || !response.access_token) {
                        if (response.error === 'access_denied') {
                            resolve(null);
                            return;
                        }
                        reject(new Error(response.error_description || response.error || 'Google did not return a token'));
                        return;
                    }
                    const seconds = Number(response.expires_in) || 0;
                    this.token = { value: response.access_token, expiresAt: Date.now() + seconds * 1000, clientId };
                    resolve(response.access_token);
                },
                error_callback: (error) => {
                    if (error.type === 'popup_closed') resolve(null);
                    else if (error.type === 'popup_failed_to_open') {
                        reject(new Error('The Google sign-in popup was blocked. Allow popups for this site and try again.'));
                    } else reject(new Error(error.message || 'Google authorisation failed'));
                },
            });
            client.requestAccessToken();
        });
    }
}

function showPicker(picker: GooglePicker, accessToken: string, config: PublicConfig): Promise<DriveFileRef[]> {
    return new Promise<DriveFileRef[]>((resolve, reject) => {
        const view = new picker.DocsView(picker.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(false);
        const instance = new picker.PickerBuilder()
            .addView(view)
            .enableFeature(picker.Feature.MULTISELECT_ENABLED)
            .setOAuthToken(accessToken)
            .setDeveloperKey(config.googlePickerApiKey)
            .setAppId(config.googleAppId)
            .setTitle('Choose files to add')
            .setCallback((response) => {
                if (response.action === picker.Action.PICKED) {
                    instance.dispose();
                    resolve(pickedFiles(response));
                } else if (response.action === picker.Action.CANCEL) {
                    instance.dispose();
                    resolve([]);
                } else if (response.action === picker.Action.ERROR) {
                    instance.dispose();
                    reject(new Error('The Google Picker reported an error'));
                }
            })
            .build();
        instance.setVisible(true);
    });
}

/** Picker response → the `{id, name, mimeType}` list the backend expects (entries without an id dropped). */
export function pickedFiles(response: PickerResponse): DriveFileRef[] {
    return (response.docs ?? [])
        .filter((doc) => typeof doc.id === 'string' && doc.id.length > 0)
        .map((doc) => ({ id: doc.id, name: doc.name ?? doc.id, mimeType: doc.mimeType || 'application/octet-stream' }));
}
