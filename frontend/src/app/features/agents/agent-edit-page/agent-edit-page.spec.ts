import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import type { Agent, FileStatus, PublicConfig } from '../../../core/models';
import { NotifyService } from '../../../core/notify/notify.service';
import { AgentEditPage } from './agent-edit-page';
import { POLL_INTERVAL_MS } from '../agent-poller';

const CONFIG: PublicConfig = {
    googleClientId: 'c', googlePickerApiKey: '', googleAppId: '', driveEnabled: false,
    maxUploadMb: 50, maxFilesPerUpload: 20, acceptedExtensions: ['.pdf', '.txt'],
    chatAttachmentMaxMb: 10, chatAttachmentsMaxFiles: 5, chatAttachmentExtensions: ['.png', '.pdf'],
};

function agentWith(...statuses: FileStatus[]): Agent {
    return {
        _id: 'a1', name: 'בית', description: 'הבית שלי', systemPrompt: 'אתה עוזר', createdAt: '', updatedAt: '',
        files: statuses.map((status, i) => ({
            _id: `f${i}`, originalName: `קובץ${i}.pdf`, ext: '.pdf', mimeType: 'application/pdf', size: 2048,
            source: 'upload', status, segmentCount: 1, charCount: 10, extraction: status === 'ready' ? 'text' : null,
            uploadedAt: '', ...(status === 'error' ? { error: 'Could not parse' } : {}),
        })),
    };
}

describe('AgentEditPage', () => {
    let fixture: ComponentFixture<AgentEditPage>;
    let http: HttpTestingController;
    let el: HTMLElement;
    const notify = { info: vi.fn(), error: vi.fn() };

    function create(id?: string): void {
        TestBed.configureTestingModule({
            imports: [AgentEditPage],
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                provideRouter([]),
                { provide: NotifyService, useValue: notify },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(AgentEditPage);
        if (id) fixture.componentRef.setInput('id', id);
        el = fixture.nativeElement as HTMLElement;
        fixture.detectChanges();
        http.expectOne('/api/config/public').flush(CONFIG);
    }

    function type(selector: string, value: string): void {
        const input = el.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
        input.value = value;
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('blur'));
        fixture.detectChanges();
    }

    function submit(): void {
        el.querySelector('form')!.dispatchEvent(new Event('submit'));
        fixture.detectChanges();
    }

    const errors = () => Array.from(el.querySelectorAll('mat-error')).map((e) => e.textContent?.trim());

    beforeEach(() => vi.clearAllMocks());
    afterEach(() => {
        http.verify();
        vi.useRealTimers();
    });

    describe('form validation (/agents/new)', () => {
        beforeEach(() => {
            create();
            fixture.detectChanges();
        });

        it('requires a name: nothing is sent and the error is shown', () => {
            submit();
            expect(errors()).toContain('Name is required');
            http.expectNone('/api/agents');
        });

        it('treats a whitespace-only name as missing', () => {
            type('input[formcontrolname=name]', '   ');
            submit();
            expect(errors()).toContain('Name is required');
            http.expectNone('/api/agents');
        });

        it('rejects names over 80 characters and prompts over 20 000', () => {
            type('input[formcontrolname=name]', 'א'.repeat(81));
            type('textarea[formcontrolname=systemPrompt]', 'x'.repeat(20_001));
            submit();
            expect(errors()).toContain('At most 80 characters');
            expect(errors().some((e) => e?.startsWith('At most 20000 characters'))).toBe(true);
            http.expectNone('/api/agents');
        });

        it('shows the system-prompt helper text and a live character counter; fields are dir="auto"', () => {
            expect(el.textContent).toContain('Describe who this agent is, how it should behave and what its mission is. Hebrew or English.');
            type('textarea[formcontrolname=systemPrompt]', 'שלום עולם');
            expect(el.textContent).toContain('9 / 20000');
            for (const name of ['name', 'description', 'systemPrompt']) {
                expect(el.querySelector(`[formcontrolname=${name}]`)!.getAttribute('dir')).toBe('auto');
            }
        });

        it('files section is disabled until the agent exists', () => {
            expect(el.textContent).toContain('Create the agent first');
            expect(el.querySelector('app-agent-files')).toBeNull();
        });

        it('creates with a trimmed Hebrew name, then navigates to the edit URL', () => {
            const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
            type('input[formcontrolname=name]', '  בית  ');
            type('textarea[formcontrolname=systemPrompt]', 'אתה עוזר לבית');
            submit();
            const req = http.expectOne({ method: 'POST', url: '/api/agents' });
            expect(req.request.body).toEqual({ name: 'בית', description: '', systemPrompt: 'אתה עוזר לבית' });
            req.flush(agentWith());
            expect(navigate).toHaveBeenCalledWith(['/agents', 'a1'], { replaceUrl: true });
        });

        it('409 duplicate name → inline error on the name field', () => {
            type('input[formcontrolname=name]', 'בית');
            submit();
            http.expectOne('/api/agents').flush(
                { error: { code: 'DUPLICATE_NAME', message: 'exists' } },
                { status: 409, statusText: 'Conflict' },
            );
            fixture.detectChanges();
            expect(errors()).toContain('Another agent already has this name');
        });
    });

    describe('edit + polling (/agents/:id)', () => {
        function load(agent: Agent): void {
            vi.useFakeTimers();
            create('a1');
            http.expectOne('/api/agents/a1').flush(agent);
            fixture.detectChanges();
        }

        it('fills the form and renders the file table', () => {
            load(agentWith('ready', 'error'));
            expect(el.querySelector<HTMLInputElement>('input[formcontrolname=name]')!.value).toBe('בית');
            const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('td.name a'));
            expect(links.map((a) => a.textContent)).toEqual(['קובץ0.pdf', 'קובץ1.pdf']);
            expect(links[0].getAttribute('href')).toBe('/api/agents/a1/files/f0/download');
            expect(links[0].getAttribute('target')).toBe('_blank');
            expect(links[0].getAttribute('dir')).toBe('auto');
            expect(el.querySelector('.chip.error')).not.toBeNull();
        });

        it('does not poll when every file is ready/error', () => {
            load(agentWith('ready', 'error'));
            vi.advanceTimersByTime(POLL_INTERVAL_MS * 3);
            http.expectNone('/api/agents/a1');
        });

        it('polls every 3 s while a file is processing and stops when it is ready', () => {
            load(agentWith('ready', 'processing'));
            vi.advanceTimersByTime(POLL_INTERVAL_MS);
            http.expectOne('/api/agents/a1').flush(agentWith('ready', 'processing'));
            fixture.detectChanges();

            vi.advanceTimersByTime(POLL_INTERVAL_MS);
            http.expectOne('/api/agents/a1').flush(agentWith('ready', 'ready'));
            fixture.detectChanges();
            expect(el.querySelectorAll('.chip.ready')).toHaveLength(2);

            vi.advanceTimersByTime(POLL_INTERVAL_MS * 3);
            http.expectNone('/api/agents/a1');
        });

        it('stops polling when the page is destroyed', () => {
            load(agentWith('pending'));
            fixture.destroy();
            vi.advanceTimersByTime(POLL_INTERVAL_MS * 3);
            http.expectNone('/api/agents/a1');
        });
    });
});
