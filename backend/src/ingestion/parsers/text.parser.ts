import fs from 'node:fs/promises';
import { cleanText, type ParsedSegment } from './types';

/** `.txt` / `.md` → one `"Document"` segment (UTF-8, BOM stripped, CRLF normalised). */
export async function parseText(filePath: string): Promise<ParsedSegment[]> {
    const text = new TextDecoder('utf-8').decode(await fs.readFile(filePath));
    return [{ index: 0, label: 'Document', text: cleanText(text).replace(/\r\n?/g, '\n').trim() }];
}
