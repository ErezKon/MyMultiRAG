import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatInputHarness } from '@angular/material/input/testing';
import { provideRouter } from '@angular/router';
import { authInterceptor } from '../../../core/auth/auth.interceptor';
import type { ProviderModels } from '../../../core/models';
import { modelOption } from '../../../core/models/model-option.fixture';
import { NotifyService } from '../../../core/notify/notify.service';
import { ModelsPage } from './models-page';

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const MODELS: ProviderModels = {
    defaultModel: null,
    refreshedAt: ago(125),
    providers: [
        {
            id: 'openai',
            label: 'OpenAI',
            models: [
                modelOption('gpt-test-a', {
                    label: 'GPT Test A',
                    pricing: { input: 2, output: 10, cacheRead: 0.2 },
                    contextWindow: 1_000_000,
                    maxOutputTokens: 128_000,
                    reasoning: { kind: 'effort', levels: ['none', 'xhigh'] },
                    input: { image: true, pdf: true },
                    webSearch: true,
                }),
            ],
        },
        { id: 'anthropic', label: 'Anthropic', models: [modelOption('claude-test-b', { label: 'Claude Test B', status: 'deprecated' })] },
    ],
};

describe('ModelsPage', () => {
    let fixture: ComponentFixture<ModelsPage>;
    let http: HttpTestingController;
    let el: HTMLElement;
    const notify = { info: vi.fn(), error: vi.fn() };

    beforeEach(() => {
        vi.clearAllMocks();
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(withInterceptors([authInterceptor])),
                provideHttpClientTesting(),
                provideRouter([]),
                { provide: NotifyService, useValue: notify },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        fixture = TestBed.createComponent(ModelsPage);
        el = fixture.nativeElement as HTMLElement;
        fixture.detectChanges();
    });

    afterEach(() => http.verify());

    function respond(models: ProviderModels = MODELS): void {
        http.expectOne({ method: 'GET', url: '/api/models' }).flush(models);
        fixture.detectChanges();
    }
    const cells = (row: Element) => Array.from(row.querySelectorAll('td')).map((td) => td.textContent?.replace(/\s+/g, ' ').trim());
    const button = () => el.querySelector('button.refresh') as HTMLButtonElement;
    const refreshed = () => el.querySelector('.refreshed')?.textContent?.trim();
    function clickRefresh() {
        button().click();
        fixture.detectChanges();
        return http.expectOne({ method: 'POST', url: '/api/models/refresh' });
    }

    it('one table per provider with prices, limits, levels, inputs and status', () => {
        respond();
        expect(Array.from(el.querySelectorAll('h2')).map((h) => h.textContent?.trim())).toEqual(['OpenAI 1', 'Anthropic 1']);
        expect(Array.from(el.querySelector('table')!.querySelectorAll('th')).map((th) => th.textContent?.trim())).toEqual([
            'Model', 'Input $/1M', 'Output $/1M', 'Cached input', 'Context', 'Max output', 'Reasoning levels', 'Accepts', 'Status',
        ]);
        const rows = el.querySelectorAll('tr[mat-row]');
        expect(rows[0].querySelector('.label')?.textContent).toBe('GPT Test A');
        expect(rows[0].querySelector('.id')?.textContent).toBe('gpt-test-a');
        expect(cells(rows[0]).slice(1)).toEqual(['$2', '$10', '$0.2', '1M', '128K', 'None, X-High', 'Image, PDF, Web', 'active']);
        expect(cells(rows[1]).slice(1)).toEqual(['—', '—', '—', '—', '—', '—', '—', 'deprecated']);
        expect(refreshed()).toBe('Last refreshed 2 hours ago');
    });

    it('the filter box narrows the rows and drops empty providers', async () => {
        respond();
        const filter = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatInputHarness);
        await filter.setValue('CLAUDE');
        expect(Array.from(el.querySelectorAll('.id')).map((e) => e.textContent)).toEqual(['claude-test-b']);
        expect(el.querySelectorAll('table')).toHaveLength(1);
        await filter.setValue('zzz');
        expect(el.querySelector('.no-match')?.textContent).toContain('zzz');
    });

    it('Refresh now: disabled while running, then the new list and time', () => {
        respond();
        const request = clickRefresh();
        expect(button().disabled).toBe(true);
        request.flush({ ...MODELS, refreshedAt: ago(0), providers: [MODELS.providers[1]] });
        fixture.detectChanges();
        expect(button().disabled).toBe(false);
        expect(refreshed()).toBe('Last refreshed just now');
        expect(el.querySelectorAll('table')).toHaveLength(1);
        expect(notify.error).not.toHaveBeenCalled();
    });

    it('a refresh that changed nothing on the server says so', () => {
        respond();
        clickRefresh().flush(MODELS);
        expect(notify.error).toHaveBeenCalledWith(expect.stringContaining('could not be refreshed'));
    });

    it('429: the server message is shown once and the list stays', () => {
        respond();
        clickRefresh().flush(
            { error: { code: 'RATE_LIMITED', message: 'Refreshed too often' } },
            { status: 429, statusText: 'Too Many Requests' },
        );
        fixture.detectChanges();
        expect(notify.error.mock.calls).toEqual([['Refreshed too often']]);
        expect(button().disabled).toBe(false);
        expect(el.querySelectorAll('table')).toHaveLength(2);
    });

    it('no providers → empty state, refresh still possible; never refreshed', () => {
        respond({ providers: [], defaultModel: null, refreshedAt: null });
        expect(el.textContent).toContain('No model is available');
        expect(refreshed()).toBe('Last refreshed never');
        expect(button().disabled).toBe(false);
    });

    it('load error → retry', () => {
        http.expectOne('/api/models').flush({}, { status: 500, statusText: 'Error' });
        fixture.detectChanges();
        expect(el.textContent).toContain('Could not load the models');
        (el.querySelector('button.retry') as HTMLButtonElement).click();
        respond();
        expect(el.querySelectorAll('table')).toHaveLength(2);
    });
});
