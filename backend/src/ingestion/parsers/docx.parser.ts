import mammoth from 'mammoth';
import { cleanText, type ParsedSegment } from './types';

/** `.docx` → one `"Document"` segment with the raw text (`mammoth.extractRawText`). */
export async function parseDocx(filePath: string): Promise<ParsedSegment[]> {
    const result = await mammoth.extractRawText({ path: filePath });
    const text = cleanText(result.value).replace(/\n{3,}/g, '\n\n').trim();
    return [{ index: 0, label: 'Document', text }];
}
