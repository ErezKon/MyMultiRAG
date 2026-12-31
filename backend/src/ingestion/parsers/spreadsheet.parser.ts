import fs from 'node:fs/promises';
import * as XLSX from 'xlsx';
import { extensionOf } from '../../files/file-types';
import { cleanText, type ParsedSegment } from './types';

/** First line of every spreadsheet segment: `Sheet: <name>` (A6). */
export const SHEET_PREFIX = 'Sheet: ';

/**
 * `.xlsx` / `.xls` / `.csv` → one segment per non-empty sheet (`"Sheet: <name>"`), text =
 * `Sheet: <name>` + newline + the sheet as CSV. CSV files are decoded as UTF-8 here (SheetJS
 * would otherwise guess a code page and corrupt Hebrew).
 */
export async function parseSpreadsheet(filePath: string): Promise<ParsedSegment[]> {
    const data = await fs.readFile(filePath);
    const workbook =
        extensionOf(filePath) === '.csv'
            ? XLSX.read(cleanText(new TextDecoder('utf-8').decode(data)), { type: 'string', raw: true })
            : XLSX.read(data, { type: 'buffer', cellDates: true });

    const segments: ParsedSegment[] = [];
    for (const name of workbook.SheetNames) {
        const sheet = workbook.Sheets[name];
        if (!sheet) continue;
        const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).replace(/\r\n?/g, '\n').trim();
        if (!csv.replace(/[,\s]/g, '')) continue; // empty sheet
        segments.push({ index: segments.length, label: `${SHEET_PREFIX}${name}`, text: `${SHEET_PREFIX}${name}\n${cleanText(csv)}` });
    }
    return segments;
}
