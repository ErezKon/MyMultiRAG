import { HttpEventType, HttpHeaderResponse, HttpResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Agent } from '../../core/models';
import { FileUploadService, type UploadUpdate, toUpdate } from './file-upload.service';

const AGENT = { _id: 'a1', name: 'x', description: '', systemPrompt: '', files: [], createdAt: '', updatedAt: '' } as Agent;

function fileOf(name: string, bytes: number): File {
    return new File([new Uint8Array(bytes)], name, { type: 'application/pdf' });
}

describe('toUpdate (HttpEvent → UploadUpdate)', () => {
    it('Sent → 0 %', () => {
        expect(toUpdate({ type: HttpEventType.Sent })).toEqual({ kind: 'progress', percent: 0 });
    });

    it('UploadProgress → rounded loaded/total, capped at 100', () => {
        expect(toUpdate({ type: HttpEventType.UploadProgress, loaded: 1, total: 3 })).toEqual({ kind: 'progress', percent: 33 });
        expect(toUpdate({ type: HttpEventType.UploadProgress, loaded: 120, total: 100 })).toEqual({ kind: 'progress', percent: 100 });
    });

    it('UploadProgress without a total is skipped', () => {
        expect(toUpdate({ type: HttpEventType.UploadProgress, loaded: 10 })).toBeNull();
    });

    it('Response → done with the agent; headers / download progress are ignored', () => {
        expect(toUpdate(new HttpResponse({ body: AGENT, status: 201 }))).toEqual({ kind: 'done', agent: AGENT });
        expect(toUpdate(new HttpHeaderResponse({ status: 201 }))).toBeNull();
        expect(toUpdate({ type: HttpEventType.DownloadProgress, loaded: 5 })).toBeNull();
    });
});

describe('FileUploadService', () => {
    let service: FileUploadService;
    let http: HttpTestingController;

    beforeEach(() => {
        TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
        service = TestBed.inject(FileUploadService);
        http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    it('posts multipart field "files" with progress reporting and maps the events', () => {
        const updates: UploadUpdate[] = [];
        service.upload('a1', [fileOf('שלום.pdf', 100)], 20).subscribe((u) => updates.push(u));

        const req = http.expectOne({ method: 'POST', url: '/api/agents/a1/files' });
        expect(req.request.reportProgress).toBe(true);
        const body = req.request.body as FormData;
        expect(body.getAll('files').map((f) => (f as File).name)).toEqual(['שלום.pdf']);

        req.event({ type: HttpEventType.UploadProgress, loaded: 50, total: 200 });
        req.event({ type: HttpEventType.UploadProgress, loaded: 200, total: 200 });
        req.flush(AGENT, { status: 201, statusText: 'Created' });

        expect(updates).toEqual([
            { kind: 'progress', percent: 0 }, // HttpEventType.Sent
            { kind: 'progress', percent: 25 },
            { kind: 'progress', percent: 100 },
            { kind: 'done', agent: AGENT },
        ]);
    });

    it('splits into batches of maxFilesPerUpload, sequentially, with overall progress weighted by size', () => {
        const updates: UploadUpdate[] = [];
        let completed = false;
        const files = [fileOf('a.pdf', 300), fileOf('b.pdf', 300), fileOf('c.pdf', 400)];
        service.upload('a1', files, 2).subscribe({ next: (u) => updates.push(u), complete: () => (completed = true) });

        const first = http.expectOne('/api/agents/a1/files');
        expect((first.request.body as FormData).getAll('files')).toHaveLength(2);
        http.expectNone('/api/agents/a1/files'); // second batch waits for the first
        first.event({ type: HttpEventType.UploadProgress, loaded: 50, total: 100 }); // 300 of 1000 bytes
        first.flush(AGENT);

        const second = http.expectOne('/api/agents/a1/files');
        expect((second.request.body as FormData).getAll('files')).toHaveLength(1);
        second.event({ type: HttpEventType.UploadProgress, loaded: 50, total: 100 }); // 600 + 200
        second.flush({ ...AGENT, name: 'second' });

        expect(updates).toEqual([
            { kind: 'progress', percent: 0 }, // batch 1 sent
            { kind: 'progress', percent: 30 },
            { kind: 'done', agent: AGENT },
            { kind: 'progress', percent: 60 }, // batch 2 sent: starts after batch 1's 600 bytes
            { kind: 'progress', percent: 80 },
            { kind: 'done', agent: { ...AGENT, name: 'second' } },
        ]);
        expect(completed).toBe(true);
    });

    it('an HTTP error ends the stream and skips the remaining batches', () => {
        let error: unknown;
        service.upload('a1', [fileOf('a.pdf', 1), fileOf('b.pdf', 1)], 1).subscribe({ error: (e) => (error = e) });
        http.expectOne('/api/agents/a1/files').flush(
            { error: { code: 'UNSUPPORTED_FILE_TYPE', message: 'nope' } },
            { status: 415, statusText: 'Unsupported' },
        );
        expect(error).toBeTruthy();
        http.expectNone('/api/agents/a1/files');
    });
});
