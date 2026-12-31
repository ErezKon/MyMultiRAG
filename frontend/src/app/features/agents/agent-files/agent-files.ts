import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    computed,
    effect,
    inject,
    input,
    model,
    signal,
    untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { type Observable, concatMap, from, last, scan } from 'rxjs';
import { AgentsApi } from '../../../core/api/agents.api';
import { DrivePickerService } from '../../../core/google/drive-picker.service';
import type { Agent, AgentFile, DriveImportFailure, PublicConfig } from '../../../core/models';
import { NotifyService } from '../../../core/notify/notify.service';
import { confirm } from '../../../shared/confirm-dialog/confirm-dialog';
import { AgentFilesTable } from '../agent-files-table/agent-files-table';
import { type FileIssue, inBatches, validateFiles } from '../agent-files.util';
import { FileUploadService } from '../file-upload.service';

interface IssueList {
    title: string;
    items: FileIssue[];
}

/** Files section of the agent form: drag-and-drop / picker upload, Google Drive import, file table. */
@Component({
    selector: 'app-agent-files',
    imports: [MatButtonModule, MatIconModule, MatProgressBarModule, MatProgressSpinnerModule, AgentFilesTable],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './agent-files.html',
    styleUrl: './agent-files.scss',
})
export class AgentFiles {
    private readonly api = inject(AgentsApi);
    private readonly uploader = inject(FileUploadService);
    private readonly drive = inject(DrivePickerService);
    private readonly dialog = inject(MatDialog);
    private readonly notify = inject(NotifyService);
    private readonly destroyRef = inject(DestroyRef);

    /** The agent; replaced with the server's copy after every change made here. */
    readonly agent = model.required<Agent>();
    readonly config = input.required<PublicConfig>();

    protected readonly dragOver = signal(false);
    protected readonly upload = signal<{ count: number; percent: number } | null>(null);
    protected readonly importing = signal(false);
    protected readonly issues = signal<IssueList | null>(null);
    protected readonly busyIds = signal<ReadonlySet<string>>(new Set());

    protected readonly accept = computed(() => this.config().acceptedExtensions.join(','));
    protected readonly downloadUrl = (file: AgentFile): string => this.api.downloadUrl(this.agent()._id, file._id);

    constructor() {
        // Load the Google scripts ahead of the click, so the token popup opens from the user gesture.
        effect(() => {
            if (this.config().driveEnabled) untracked(() => this.drive.preload());
        });
    }

    protected onDragOver(event: DragEvent): void {
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        this.dragOver.set(true);
    }

    protected onDragLeave(event: DragEvent): void {
        const zone = event.currentTarget as HTMLElement;
        if (!zone.contains(event.relatedTarget as Node | null)) this.dragOver.set(false);
    }

    protected onDrop(event: DragEvent): void {
        event.preventDefault();
        this.dragOver.set(false);
        this.addFiles(Array.from(event.dataTransfer?.files ?? []));
    }

    protected onPicked(input: HTMLInputElement): void {
        const files = Array.from(input.files ?? []);
        input.value = '';
        this.addFiles(files);
    }

    /** Validate on the client, then upload the accepted files with progress. */
    addFiles(files: File[]): void {
        if (files.length === 0) return;
        if (this.upload()) {
            this.notify.info('Wait for the current upload to finish.');
            return;
        }
        const { accepted, rejected } = validateFiles(files, this.config());
        this.issues.set(rejected.length ? { title: 'Not uploaded', items: rejected } : null);
        if (accepted.length === 0) return;

        this.upload.set({ count: accepted.length, percent: 0 });
        this.uploader
            .upload(this.agent()._id, accepted, this.config().maxFilesPerUpload)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: (update) => {
                    if (update.kind === 'progress') this.upload.set({ count: accepted.length, percent: update.percent });
                    else this.agent.set(update.agent);
                },
                error: () => this.upload.set(null),
                complete: () => {
                    this.upload.set(null);
                    this.notify.info(`Uploaded ${accepted.length} file${accepted.length === 1 ? '' : 's'}`);
                },
            });
    }

    /** Google Picker → `POST /files/drive` (in batches of `maxFilesPerUpload`), then report failures. */
    protected async importFromDrive(): Promise<void> {
        if (this.importing()) return;
        this.importing.set(true);
        this.issues.set(null);
        try {
            const picked = await this.drive.pick(this.config());
            if (!picked) {
                this.importing.set(false);
                return;
            }
            const agentId = this.agent()._id;
            from(inBatches(picked.files, this.config().maxFilesPerUpload))
                .pipe(
                    concatMap((files) => this.api.importFromDrive(agentId, { accessToken: picked.accessToken, files })),
                    scan((acc, res) => ({ agent: res.agent, failed: [...acc.failed, ...res.failed] }), {
                        agent: this.agent(),
                        failed: [] as DriveImportFailure[],
                    }),
                    last(),
                    takeUntilDestroyed(this.destroyRef),
                )
                .subscribe({
                    next: ({ agent, failed }) => {
                        this.agent.set(agent);
                        const saved = picked.files.length - failed.length;
                        if (failed.length) this.issues.set({ title: 'Not imported from Google Drive', items: failed });
                        if (saved > 0) this.notify.info(`Imported ${saved} file${saved === 1 ? '' : 's'} from Google Drive`);
                        this.importing.set(false);
                    },
                    error: () => this.importing.set(false),
                });
        } catch (err) {
            this.importing.set(false);
            this.notify.error(err instanceof Error ? err.message : 'Google Drive import failed');
        }
    }

    protected reindex(file: AgentFile): void {
        this.withBusy(file, this.api.reindexFile(this.agent()._id, file._id), (agent) => this.agent.set(agent));
    }

    protected remove(file: AgentFile): void {
        confirm(this.dialog, {
            title: 'Delete this file?',
            message: `“${file.originalName}” and its indexed text are removed from the agent.`,
            destructive: true,
        }).subscribe((ok) => {
            if (!ok) return;
            this.withBusy(file, this.api.deleteFile(this.agent()._id, file._id), () =>
                this.agent.update((a) => ({ ...a, files: a.files.filter((f) => f._id !== file._id) })),
            );
        });
    }

    private withBusy<T>(file: AgentFile, request: Observable<T>, done: (value: T) => void): void {
        this.setBusy(file._id, true);
        request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
            next: (value) => done(value),
            error: () => this.setBusy(file._id, false),
            complete: () => this.setBusy(file._id, false),
        });
    }

    private setBusy(id: string, busy: boolean): void {
        this.busyIds.update((ids) => {
            const next = new Set(ids);
            if (busy) next.add(id);
            else next.delete(id);
            return next;
        });
    }
}
