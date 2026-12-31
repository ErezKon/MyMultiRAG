/**
 * Minimal typings for the parts of Google Identity Services (`accounts.google.com/gsi/client`)
 * this app uses. Reference: https://developers.google.com/identity/gsi/web/reference/js-reference
 */

export interface CredentialResponse {
    /** The Google ID token (JWT). */
    credential: string;
    select_by?: string;
}

export interface IdConfiguration {
    client_id: string;
    callback: (response: CredentialResponse) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    ux_mode?: 'popup' | 'redirect';
    itp_support?: boolean;
    use_fedcm_for_prompt?: boolean;
}

export interface GsiButtonConfiguration {
    type?: 'standard' | 'icon';
    theme?: 'outline' | 'filled_blue' | 'filled_black';
    size?: 'large' | 'medium' | 'small';
    text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
    shape?: 'rectangular' | 'pill' | 'circle' | 'square';
    logo_alignment?: 'left' | 'center';
    width?: number;
    locale?: string;
}

export interface GoogleAccountsId {
    initialize(config: IdConfiguration): void;
    renderButton(parent: HTMLElement, options: GsiButtonConfiguration): void;
    disableAutoSelect(): void;
}

// --- OAuth 2 token model (GIS `google.accounts.oauth2`), checked against @types/google.accounts 0.0.18.

export interface TokenResponse {
    access_token: string;
    /** Lifetime in seconds, as a string. */
    expires_in: string;
    scope: string;
    token_type: string;
    error?: string;
    error_description?: string;
}

export interface ClientConfigError extends Error {
    type: 'unknown' | 'popup_closed' | 'popup_failed_to_open';
}

export interface TokenClientConfig {
    client_id: string;
    scope: string;
    callback: (response: TokenResponse) => void;
    error_callback?: (error: ClientConfigError) => void;
    prompt?: '' | 'none' | 'consent' | 'select_account';
}

export interface TokenClient {
    requestAccessToken(overrideConfig?: { prompt?: TokenClientConfig['prompt'] }): void;
}

export interface GoogleAccountsOAuth2 {
    initTokenClient(config: TokenClientConfig): TokenClient;
}

// --- Google Picker (`google.picker`, loaded by `gapi.load('picker')`), checked against
// @types/google.picker 0.0.52. Only the members this app calls are declared.

export interface PickerDocument {
    id: string;
    name?: string;
    mimeType?: string;
}

export interface PickerResponse {
    /** `'picked'`, `'cancel'`, `'loaded'` or `'error'`. */
    action: string;
    docs?: PickerDocument[];
}

export interface DocsView {
    setIncludeFolders(included: boolean): DocsView;
    setSelectFolderEnabled(enabled: boolean): DocsView;
}

export interface Picker {
    setVisible(visible: boolean): Picker;
    dispose(): void;
}

export interface PickerBuilder {
    addView(view: DocsView): PickerBuilder;
    enableFeature(feature: string): PickerBuilder;
    setOAuthToken(token: string): PickerBuilder;
    setDeveloperKey(key: string): PickerBuilder;
    setAppId(appId: string): PickerBuilder;
    setOrigin(origin: string): PickerBuilder;
    setTitle(title: string): PickerBuilder;
    setCallback(callback: (response: PickerResponse) => void): PickerBuilder;
    build(): Picker;
}

export interface GooglePicker {
    PickerBuilder: new () => PickerBuilder;
    DocsView: new (viewId?: string) => DocsView;
    ViewId: { DOCS: string };
    Feature: { MULTISELECT_ENABLED: string };
    Action: { PICKED: string; CANCEL: string; ERROR: string };
}

/** `window.gapi` from `https://apis.google.com/js/api.js`. */
export interface Gapi {
    load(
        libraries: string,
        config: { callback: () => void; onerror?: () => void; timeout?: number; ontimeout?: () => void },
    ): void;
}

/** `window.google`: GIS fills `accounts`, `gapi.load('picker')` fills `picker`. */
export interface GoogleNamespace {
    accounts: {
        id: GoogleAccountsId;
        oauth2?: GoogleAccountsOAuth2;
    };
    picker?: GooglePicker;
}
