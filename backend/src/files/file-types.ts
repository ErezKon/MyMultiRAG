import path from 'node:path';
import { AppError } from '../utils/errors';

/**
 * The A6 allow-list: which extensions may be uploaded/imported, which parser family handles them
 * (Phase 3) and the MIME types we expect for them. The first MIME type of each entry is the
 * canonical one: it is stored on the file and used as `Content-Type` on download.
 */
export type FileKind = 'pdf' | 'docx' | 'spreadsheet' | 'text' | 'image';

export interface FileTypeInfo {
    kind: FileKind;
    /** Expected MIME types; `[0]` is canonical. */
    mimeTypes: readonly string[];
}

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export const FILE_TYPES: Readonly<Record<string, FileTypeInfo>> = {
    '.pdf': { kind: 'pdf', mimeTypes: ['application/pdf'] },
    '.docx': { kind: 'docx', mimeTypes: [DOCX] },
    '.xlsx': { kind: 'spreadsheet', mimeTypes: [XLSX] },
    '.xls': { kind: 'spreadsheet', mimeTypes: ['application/vnd.ms-excel'] },
    '.csv': { kind: 'spreadsheet', mimeTypes: ['text/csv', 'application/csv', 'application/vnd.ms-excel', 'text/plain'] },
    '.txt': { kind: 'text', mimeTypes: ['text/plain'] },
    '.md': { kind: 'text', mimeTypes: ['text/markdown', 'text/x-markdown', 'text/plain'] },
    '.png': { kind: 'image', mimeTypes: ['image/png'] },
    '.jpg': { kind: 'image', mimeTypes: ['image/jpeg'] },
    '.jpeg': { kind: 'image', mimeTypes: ['image/jpeg'] },
    '.webp': { kind: 'image', mimeTypes: ['image/webp'] },
    '.gif': { kind: 'image', mimeTypes: ['image/gif'] },
};

/** Accepted extensions (lower-case, with dot), as exposed by `GET /api/config/public`. */
export const acceptedExtensions: readonly string[] = Object.keys(FILE_TYPES);

/** File types that can be attached to an open chat: the ones providers take as model input. */
export const CHAT_ATTACHMENT_TYPES: Readonly<Record<string, FileTypeInfo>> = Object.fromEntries(
    ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.pdf'].map((ext) => [ext, FILE_TYPES[ext]]),
);

/** Attachment extensions, as exposed by `GET /api/config/public`. */
export const chatAttachmentExtensions: readonly string[] = Object.keys(CHAT_ATTACHMENT_TYPES);

/**
 * Google-native Drive types and what they are exported to (A6):
 * Docs → `.docx`, Sheets → `.xlsx`, Slides → `.pdf`.
 */
export const DRIVE_EXPORTS: Readonly<Record<string, { mimeType: string; ext: string }>> = {
    'application/vnd.google-apps.document': { mimeType: DOCX, ext: '.docx' },
    'application/vnd.google-apps.spreadsheet': { mimeType: XLSX, ext: '.xlsx' },
    'application/vnd.google-apps.presentation': { mimeType: 'application/pdf', ext: '.pdf' },
};

/** Prefix shared by every Google-native (Docs editors, folders, …) Drive MIME type. */
export const GOOGLE_NATIVE_PREFIX = 'application/vnd.google-apps.';

/** Lower-cased extension of a file name, with the dot (`''` when there is none). */
export function extensionOf(fileName: string): string {
    return path.extname(fileName).toLowerCase();
}

/** Allow-list entry for `fileName`, or `null` when its extension is not supported. */
export function fileTypeFor(fileName: string, types = FILE_TYPES): (FileTypeInfo & { ext: string }) | null {
    const ext = extensionOf(fileName);
    const info = Object.hasOwn(types, ext) ? types[ext] : undefined;
    return info ? { ...info, ext } : null;
}

/** The 415 error used whenever a file type is not on the allow-list. */
export function unsupportedTypeError(fileName: string, accepted = acceptedExtensions): AppError {
    return new AppError(
        415,
        'UNSUPPORTED_FILE_TYPE',
        `Unsupported file type: "${fileName}". Accepted: ${accepted.join(', ')}`,
    );
}

/**
 * Validate a file name against the allow-list.
 * @returns the lower-case extension and canonical MIME type.
 * @throws AppError 415 `UNSUPPORTED_FILE_TYPE` listing the accepted extensions.
 */
export function assertSupported(fileName: string): { ext: string; kind: FileKind; mimeType: string } {
    const info = fileTypeFor(fileName);
    if (!info) throw unsupportedTypeError(fileName);
    return { ext: info.ext, kind: info.kind, mimeType: info.mimeTypes[0] };
}

/** Like {@link assertSupported}, for a file attached to an open chat. */
export function assertChatAttachment(fileName: string): { ext: string; mimeType: string } {
    const info = fileTypeFor(fileName, CHAT_ATTACHMENT_TYPES);
    if (!info) throw unsupportedTypeError(fileName, chatAttachmentExtensions);
    return { ext: info.ext, mimeType: info.mimeTypes[0] };
}

/** `Content-Type` header for serving a stored file (text types get an explicit UTF-8 charset). */
export function contentTypeFor(ext: string): string {
    const info = Object.hasOwn(FILE_TYPES, ext) ? FILE_TYPES[ext] : undefined;
    if (!info) return 'application/octet-stream';
    const mime = info.mimeTypes[0];
    return mime.startsWith('text/') ? `${mime}; charset=utf-8` : mime;
}

/**
 * Make a client-supplied file name safe to store and display: Unicode-normalised, without path
 * parts, control characters or surrounding whitespace, at most 255 characters (the extension is
 * kept). The result is only ever stored in the DB, never used in a path.
 */
export function cleanFileName(name: string): string {
    // eslint-disable-next-line no-control-regex
    let clean = path.basename(name.replace(/\\/g, '/')).normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (clean.length > 255) {
        const ext = path.extname(clean).slice(0, 20);
        clean = clean.slice(0, 255 - ext.length) + ext;
    }
    return clean || 'file';
}

/**
 * Multer delivers `originalname` latin1-decoded (A7), so a UTF-8 name such as `שלום.txt` arrives
 * as mojibake. Re-decode it as UTF-8. If the name already contains characters above U+00FF it was
 * decoded correctly (e.g. an RFC 8187 `filename*`), and if the bytes are not valid UTF-8 the
 * client really sent latin1. In both of those cases the name is returned unchanged.
 */
export function fixLatin1FileName(name: string): string {
    if (/[^\u0000-\u00ff]/.test(name)) return name;
    const decoded = Buffer.from(name, 'latin1').toString('utf8');
    return decoded.includes('\uFFFD') ? name : decoded;
}
