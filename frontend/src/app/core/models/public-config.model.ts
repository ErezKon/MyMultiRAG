/** `GET /api/config/public`: runtime settings for the browser (no secrets). */
export interface PublicConfig {
    googleClientId: string;
    googlePickerApiKey: string;
    googleAppId: string;
    driveEnabled: boolean;
    maxUploadMb: number;
    maxFilesPerUpload: number;
    /** Lower-case, with the dot, e.g. `.pdf`. */
    acceptedExtensions: string[];
}
