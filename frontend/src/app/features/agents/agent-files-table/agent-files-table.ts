import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { AgentFile } from '../../../core/models';
import { fileIcon, formatBytes } from '../agent-files.util';

/** The agent's source documents: type, name (download link), size, source, status, extraction, actions. */
@Component({
    selector: 'app-agent-files-table',
    imports: [MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatTooltipModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './agent-files-table.html',
    styleUrl: './agent-files-table.scss',
})
export class AgentFilesTable {
    readonly files = input.required<AgentFile[]>();
    /** Builds the download URL of a file. */
    readonly downloadUrl = input.required<(file: AgentFile) => string>();
    /** Ids of files with a request in flight (their actions are disabled). */
    readonly busyIds = input<ReadonlySet<string>>(new Set());

    readonly reindex = output<AgentFile>();
    readonly remove = output<AgentFile>();

    protected readonly icon = fileIcon;
    protected readonly size = formatBytes;

    protected working(file: AgentFile): boolean {
        return file.status === 'pending' || file.status === 'processing';
    }
}
