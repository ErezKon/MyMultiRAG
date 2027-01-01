import { HttpEventType, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { of } from 'rxjs';
import { DrivePickerService } from '../../../core/google/drive-picker.service';
import type { Agent, AgentFile, PublicConfig } from '../../../core/models';
import { NotifyService } from '../../../core/notify/notify.service';
import { AgentFiles } from './agent-files';

const CONFIG: PublicConfig = {
    googleClientId: 'c', googlePickerApiKey: 'k', googleAppId: '1', driveEnabled: false,
    maxUploadMb: 1, maxFilesPerUpload: 20, acceptedExtensions: ['.pdf', '.txt'],
    chatAttachmentMaxMb: 10, chatAttachmentsMaxFiles: 5, chatAttachmentExtensions: ['.png', '.pdf'],
};

function fileRow(id: string, name: string): AgentFile {
    return {
        _id: id, originalName: name, ext: '.pdf', mimeType: 'application/pdf', size: 10, source: 'upload',
        status: 'ready', segmentCount: 1, charCount: 1, extraction: 'text', uploadedAt: '',
    };
}

const AGENT: Agent = { _id: 'a1', name: 'בית', description: '', systemPrompt: '', createdAt: '', updatedAt: '', files: [] };

describe('AgentFiles', () => {
    let fixture: ComponentFixture<AgentFiles>;
    let http: HttpTestingController;
    let el: HTMLElement;
    let agentChanges: Agent[];
    const drive = { preload: vi.fn(), pick: vi.fn() };
    const notify = { info: vi.fn(), error: vi.fn() };
    const dialog = { open: vi.fn(() => ({ afterClosed: () => of(true) })) };

    function create(agent: Agent, config: Partial<PublicConfig> = {}): void {
        TestBed.configureTestingModule({
            imports: [AgentFiles],
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                { provide: DrivePickerService, useValue: drive },
                { provide: NotifyService, useValue: notify },
                { provide: MatDialog, useValue: dialog },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(AgentFiles);
        fixture.componentRef.setInput('agent', agent);
        fixture.componentRef.setInput('config', { ...CONFIG, ...config });
        agentChanges = [];
        fixture.componentInstance.agent.subscribe((a) => agentChanges.push(a));
        el = fixture.nativeElement as HTMLElement;
        fixture.detectChanges();
    }

    beforeEach(() => vi.clearAllMocks());
    afterEach(() => http.verify());

    const driveButton = () => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Google Drive'));

    it('picker input accepts the configured extensions; empty agent shows a hint; Drive hidden when disabled', () => {
        create(AGENT);
        const input = el.querySelector('input[type=file]') as HTMLInputElement;
        expect(input.accept).toBe('.pdf,.txt');
        expect(input.multiple).toBe(true);
        expect(el.textContent).toContain('No files yet');
        expect(driveButton()).toBeUndefined();
        expect(drive.preload).not.toHaveBeenCalled();
    });

    it('refuses invalid files on the client and uploads the rest with a progress bar', () => {
        create(AGENT);
        fixture.componentInstance.addFiles([new File(['x'], 'run.exe'), new File(['hello'], 'חוזה.pdf')]);
        fixture.detectChanges();
        expect(el.querySelector('.issues')?.textContent).toContain('run.exe');

        const req = http.expectOne({ method: 'POST', url: '/api/agents/a1/files' });
        expect((req.request.body as FormData).getAll('files').map((f) => (f as File).name)).toEqual(['חוזה.pdf']);
        req.event({ type: HttpEventType.UploadProgress, loaded: 40, total: 100 });
        fixture.detectChanges();
        expect(el.querySelector('mat-progress-bar')).not.toBeNull();
        expect(el.querySelector('.progress')?.textContent).toContain('40%');

        const updated = { ...AGENT, files: [{ ...fileRow('f1', 'חוזה.pdf'), status: 'pending' as const }] };
        req.flush(updated);
        fixture.detectChanges();
        expect(agentChanges).toEqual([updated]);
        expect(el.querySelector('mat-progress-bar')).toBeNull();
        expect(notify.info).toHaveBeenCalledWith('Uploaded 1 file');
    });

    it('nothing is sent when every file is refused', () => {
        create(AGENT);
        fixture.componentInstance.addFiles([new File([], 'empty.txt')]);
        fixture.detectChanges();
        expect(el.querySelector('.issues')?.textContent).toContain('The file is empty');
        http.expectNone('/api/agents/a1/files');
    });

    it('Drive: preloads, imports the picked files and lists per-file failures', async () => {
        create(AGENT, { driveEnabled: true });
        expect(drive.preload).toHaveBeenCalled();
        drive.pick.mockResolvedValue({
            accessToken: 'tok',
            files: [{ id: 'd1', name: 'a.pdf', mimeType: 'application/pdf' }, { id: 'd2', name: 'b.zip', mimeType: 'application/zip' }],
        });
        driveButton()!.click();
        await Promise.resolve();
        await Promise.resolve();
        const req = http.expectOne({ method: 'POST', url: '/api/agents/a1/files/drive' });
        expect(req.request.body).toEqual({ accessToken: 'tok', files: expect.any(Array) });
        const updated = { ...AGENT, files: [fileRow('f1', 'a.pdf')] };
        req.flush({ agent: updated, failed: [{ name: 'b.zip', reason: 'Unsupported file type' }] });
        fixture.detectChanges();
        expect(agentChanges).toEqual([updated]);
        expect(el.querySelector('.issues')?.textContent).toContain('Not imported from Google Drive');
        expect(el.querySelector('.issues')?.textContent).toContain('b.zip: Unsupported file type');
        expect(notify.info).toHaveBeenCalledWith('Imported 1 file from Google Drive');
    });

    it('Drive: a cancelled picker sends nothing', async () => {
        create(AGENT, { driveEnabled: true });
        drive.pick.mockResolvedValue(null);
        driveButton()!.click();
        await Promise.resolve();
        http.expectNone('/api/agents/a1/files/drive');
    });

    it('re-index and delete (after confirmation) update the agent', () => {
        create({ ...AGENT, files: [fileRow('f1', 'a.pdf'), fileRow('f2', 'b.pdf')] });
        const buttons = (label: string) => el.querySelectorAll<HTMLButtonElement>(`button[aria-label="${label}"]`);

        buttons('Re-index')[0].click();
        const reindexed = { ...AGENT, files: [{ ...fileRow('f1', 'a.pdf'), status: 'pending' as const }, fileRow('f2', 'b.pdf')] };
        http.expectOne({ method: 'POST', url: '/api/agents/a1/files/f1/reindex' }).flush(reindexed);
        expect(agentChanges.at(-1)).toEqual(reindexed);

        buttons('Delete')[1].click();
        expect(dialog.open).toHaveBeenCalled();
        http.expectOne({ method: 'DELETE', url: '/api/agents/a1/files/f2' }).flush(null, { status: 204, statusText: 'No Content' });
        expect(agentChanges.at(-1)?.files.map((f) => f._id)).toEqual(['f1']);
    });
});
