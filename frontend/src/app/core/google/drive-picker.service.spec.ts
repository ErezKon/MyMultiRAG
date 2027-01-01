import { TestBed } from '@angular/core/testing';
import type { PublicConfig } from '../models';
import { DRIVE_SCOPE, DrivePickerService, pickedFiles } from './drive-picker.service';
import { type DrivePickerApis, GoogleApisService } from './google-apis.service';
import type { PickerResponse, TokenClientConfig } from './google-types';

const CONFIG: PublicConfig = {
    googleClientId: 'client-1', googlePickerApiKey: 'browser-key', googleAppId: '1234', driveEnabled: true,
    maxUploadMb: 50, maxFilesPerUpload: 20, acceptedExtensions: ['.pdf'],
    chatAttachmentMaxMb: 10, chatAttachmentsMaxFiles: 5, chatAttachmentExtensions: ['.png', '.pdf'],
};

/** Fake GIS token client + Picker that answer with scripted results. */
function fakeApis(token: { response?: Partial<{ access_token: string; expires_in: string; error: string }>; errorType?: string }, picked: PickerResponse) {
    const calls = { tokenConfig: null as TokenClientConfig | null, tokenRequests: 0, builder: [] as string[] };
    const builder: Record<string, (...args: unknown[]) => unknown> = {};
    for (const name of ['addView', 'enableFeature', 'setOAuthToken', 'setDeveloperKey', 'setAppId', 'setTitle']) {
        builder[name] = (...args: unknown[]) => {
            calls.builder.push(`${name}(${args.map((a) => (typeof a === 'object' ? 'view' : String(a))).join(',')})`);
            return builder;
        };
    }
    let callback: (r: PickerResponse) => void = () => undefined;
    builder['setCallback'] = (cb: unknown) => {
        callback = cb as typeof callback;
        return builder;
    };
    builder['build'] = () => ({ setVisible: () => callback(picked), dispose: vi.fn() });

    const apis = {
        oauth2: {
            initTokenClient: (config: TokenClientConfig) => {
                calls.tokenConfig = config;
                return {
                    requestAccessToken: () => {
                        calls.tokenRequests++;
                        if (token.errorType) config.error_callback?.({ type: token.errorType } as never);
                        else config.callback({ scope: '', token_type: 'Bearer', expires_in: '3599', access_token: '', ...token.response });
                    },
                };
            },
        },
        picker: {
            PickerBuilder: function () {
                return builder;
            },
            DocsView: function () {
                const view = { setIncludeFolders: () => view, setSelectFolderEnabled: () => view };
                return view;
            },
            ViewId: { DOCS: 'all' },
            Feature: { MULTISELECT_ENABLED: 'multiselectEnabled' },
            Action: { PICKED: 'picked', CANCEL: 'cancel', ERROR: 'error' },
        },
    } as unknown as DrivePickerApis;
    return { apis, calls };
}

describe('DrivePickerService', () => {
    function setUp(apis: DrivePickerApis): DrivePickerService {
        TestBed.configureTestingModule({
            providers: [{ provide: GoogleApisService, useValue: { loadDrivePicker: () => Promise.resolve(apis) } }],
        });
        return TestBed.inject(DrivePickerService);
    }

    it('gets a drive.file token, opens a multi-select picker and returns the picked files', async () => {
        const { apis, calls } = fakeApis(
            { response: { access_token: 'tok' } },
            { action: 'picked', docs: [{ id: 'd1', name: 'חשבון.pdf', mimeType: 'application/pdf' }] },
        );
        const service = setUp(apis);
        const result = await service.pick(CONFIG);
        expect(result).toEqual({ accessToken: 'tok', files: [{ id: 'd1', name: 'חשבון.pdf', mimeType: 'application/pdf' }] });
        expect(calls.tokenConfig?.client_id).toBe('client-1');
        expect(calls.tokenConfig?.scope).toBe(DRIVE_SCOPE);
        expect(calls.builder).toEqual(
            expect.arrayContaining(['enableFeature(multiselectEnabled)', 'setOAuthToken(tok)', 'setDeveloperKey(browser-key)', 'setAppId(1234)']),
        );

        await service.pick(CONFIG); // token reused while valid
        expect(calls.tokenRequests).toBe(1);
    });

    it('returns null when the consent popup is closed or the picker cancelled', async () => {
        expect(await setUp(fakeApis({ errorType: 'popup_closed' }, { action: 'picked' }).apis).pick(CONFIG)).toBeNull();
        TestBed.resetTestingModule();
        expect(await setUp(fakeApis({ response: { access_token: 't' } }, { action: 'cancel' }).apis).pick(CONFIG)).toBeNull();
    });

    it('rejects with a clear message when the popup is blocked', async () => {
        const service = setUp(fakeApis({ errorType: 'popup_failed_to_open' }, { action: 'picked' }).apis);
        await expect(service.pick(CONFIG)).rejects.toThrow(/popup was blocked/);
    });

    it('pickedFiles drops entries without an id and fills missing fields', () => {
        expect(pickedFiles({ action: 'picked', docs: [{ id: '' }, { id: 'x' }] })).toEqual([
            { id: 'x', name: 'x', mimeType: 'application/octet-stream' },
        ]);
        expect(pickedFiles({ action: 'picked' })).toEqual([]);
    });
});
