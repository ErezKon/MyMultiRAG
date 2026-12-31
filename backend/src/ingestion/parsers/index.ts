import type { FileKind } from '../../files/file-types';
import { parseDocx } from './docx.parser';
import { parseImage } from './image.parser';
import { parsePdf } from './pdf.parser';
import { parseSpreadsheet } from './spreadsheet.parser';
import { parseText } from './text.parser';
import type { Parser } from './types';

export type { ParsedSegment, Parser } from './types';

/** Parser per A6 file kind. */
export const PARSERS: Readonly<Record<FileKind, Parser>> = {
    pdf: parsePdf,
    docx: parseDocx,
    spreadsheet: parseSpreadsheet,
    text: parseText,
    image: parseImage,
};
