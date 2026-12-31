/** Agent JSON as returned by `/api/agents` (A4 `agents`, ids and dates serialised as strings). */

export type FileSource = 'upload' | 'gdrive';
export type FileStatus = 'pending' | 'processing' | 'ready' | 'error';
export type ExtractionMethod = 'text' | 'vision' | 'ocr' | 'mixed';

/** A source document embedded in its agent. A `ready` file may still carry an `error` (warning). */
export interface AgentFile {
    _id: string;
    originalName: string;
    ext: string;
    mimeType: string;
    size: number;
    source: FileSource;
    driveFileId?: string;
    status: FileStatus;
    error?: string;
    segmentCount: number;
    charCount: number;
    extraction: ExtractionMethod | null;
    uploadedAt: string;
    createdAt?: string;
    updatedAt?: string;
}

export interface Agent {
    _id: string;
    name: string;
    description: string;
    systemPrompt: string;
    files: AgentFile[];
    createdAt: string;
    updatedAt: string;
}

/** `POST /api/agents` body. */
export interface CreateAgentRequest {
    name: string;
    description?: string;
    systemPrompt?: string;
}

/** `PATCH /api/agents/:id` body. */
export type UpdateAgentRequest = Partial<CreateAgentRequest>;

/** A file chosen in the Google Picker, sent to `POST /api/agents/:id/files/drive`. */
export interface DriveFileRef {
    id: string;
    name: string;
    mimeType: string;
}

export interface DriveImportRequest {
    accessToken: string;
    files: DriveFileRef[];
}

/** A Drive file that could not be imported, with Google's or the server's reason. */
export interface DriveImportFailure {
    name: string;
    reason: string;
}

/** `POST /api/agents/:id/files/drive` response: 201 if any file was saved, 200 if all failed. */
export interface DriveImportResponse {
    agent: Agent;
    failed: DriveImportFailure[];
}
