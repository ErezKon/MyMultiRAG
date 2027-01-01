import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ConversationsApi } from '../../../core/api/conversations.api';
import type { Attachment } from '../../../core/models';
import { extensionOf, fileIcon, formatBytes } from '../../agents/agent-files.util';

/**
 * Files of a question. `files` are local ones that are not on the server yet: name and size, plus a
 * remove button when `removable` (composer). `attachments` are stored ones: an image is a thumbnail,
 * a PDF a chip; both open the file in a new tab.
 */
@Component({
    selector: 'app-attachment-chips',
    imports: [MatButtonModule, MatIconModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './attachment-chips.html',
    styleUrl: './attachment-chips.scss',
})
export class AttachmentChips {
    private readonly api = inject(ConversationsApi);

    readonly files = input<readonly File[]>([]);
    readonly removable = input(false);
    readonly attachments = input<readonly Attachment[]>([]);
    /** The conversation of `attachments` (for the links). */
    readonly conversationId = input<string | null>(null);

    readonly remove = output<File>();

    protected readonly formatBytes = formatBytes;

    protected icon(name: string): string {
        return fileIcon(extensionOf(name));
    }

    protected isImage(attachment: Attachment): boolean {
        return attachment.mimeType.startsWith('image/');
    }

    protected url(attachment: Attachment): string | null {
        const conversationId = this.conversationId();
        return conversationId ? this.api.attachmentUrl(conversationId, attachment._id) : null;
    }
}
