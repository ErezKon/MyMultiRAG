import { FILE_TYPES, extensionOf } from '../../files/file-types';
import type { ParsedSegment } from './types';

/** Image → one empty `"Image"` segment that the vision/OCR step transcribes from the file itself. */
export async function parseImage(filePath: string): Promise<ParsedSegment[]> {
    const ext = extensionOf(filePath);
    const mime = Object.hasOwn(FILE_TYPES, ext) ? FILE_TYPES[ext].mimeTypes[0] : 'image/png';
    return [{ index: 0, label: 'Image', text: '', needsOcr: true, imagePath: filePath, imageMimeType: mime }];
}
