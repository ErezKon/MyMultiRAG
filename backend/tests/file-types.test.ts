import {
    acceptedExtensions,
    assertChatAttachment,
    assertSupported,
    cleanFileName,
    contentTypeFor,
    DRIVE_EXPORTS,
    fileTypeFor,
    fixLatin1FileName,
} from '../src/files/file-types';

describe('file-types (A6 allow-list)', () => {
    it('lists exactly the A6 extensions', () => {
        expect([...acceptedExtensions].sort()).toEqual(
            ['.csv', '.docx', '.gif', '.jpeg', '.jpg', '.md', '.pdf', '.png', '.txt', '.webp', '.xls', '.xlsx'],
        );
    });

    it('maps extensions case-insensitively to kinds and canonical MIME types', () => {
        expect(assertSupported('Report.PDF')).toEqual({ ext: '.pdf', kind: 'pdf', mimeType: 'application/pdf' });
        expect(fileTypeFor('a.xls')?.kind).toBe('spreadsheet');
        expect(fileTypeFor('a.jpeg')?.mimeTypes[0]).toBe('image/jpeg');
        expect(fileTypeFor('notes.md')?.kind).toBe('text');
    });

    it('rejects unsupported or missing extensions with 415 listing the accepted ones', () => {
        for (const name of ['a.doc', 'a.ppt', 'a.exe', 'noext', '.txt.', 'a.toString', 'a.constructor']) {
            expect(() => assertSupported(name)).toThrow(
                expect.objectContaining({ status: 415, code: 'UNSUPPORTED_FILE_TYPE', message: expect.stringContaining('.pdf, .docx') }),
            );
        }
    });

    it('chat attachments are images and PDF only', () => {
        expect(assertChatAttachment('Scan.PDF')).toEqual({ ext: '.pdf', mimeType: 'application/pdf' });
        expect(assertChatAttachment('a.jpg')).toEqual({ ext: '.jpg', mimeType: 'image/jpeg' });
        for (const name of ['a.txt', 'a.docx', 'noext', 'a.constructor']) {
            expect(() => assertChatAttachment(name)).toThrow(
                expect.objectContaining({ status: 415, code: 'UNSUPPORTED_FILE_TYPE', message: expect.stringMatching(/Accepted: \.png, \.jpg, \.jpeg, \.webp, \.gif, \.pdf$/) }),
            );
        }
    });

    it('content types carry a UTF-8 charset for text', () => {
        expect(contentTypeFor('.txt')).toBe('text/plain; charset=utf-8');
        expect(contentTypeFor('.png')).toBe('image/png');
        expect(contentTypeFor('.bin')).toBe('application/octet-stream');
    });

    it('exports Google-native Docs/Sheets/Slides to docx/xlsx/pdf', () => {
        expect(DRIVE_EXPORTS['application/vnd.google-apps.document'].ext).toBe('.docx');
        expect(DRIVE_EXPORTS['application/vnd.google-apps.spreadsheet'].ext).toBe('.xlsx');
        expect(DRIVE_EXPORTS['application/vnd.google-apps.presentation']).toEqual({ mimeType: 'application/pdf', ext: '.pdf' });
    });
});

describe('file name handling', () => {
    it('re-decodes latin1-mangled UTF-8 names (A7)', () => {
        const mangled = Buffer.from('שלום.txt', 'utf8').toString('latin1');
        expect(fixLatin1FileName(mangled)).toBe('שלום.txt');
    });

    it('leaves correctly decoded and genuine latin1 names alone', () => {
        expect(fixLatin1FileName('שלום.txt')).toBe('שלום.txt');
        expect(fixLatin1FileName('plain.txt')).toBe('plain.txt');
        expect(fixLatin1FileName('café.txt')).toBe('café.txt'); // "é" alone is not valid UTF-8
    });

    it('strips path parts and control characters, caps the length, keeps the extension', () => {
        expect(cleanFileName('../../etc/passwd.txt')).toBe('passwd.txt');
        expect(cleanFileName('C:\\Users\\me\\a.pdf')).toBe('a.pdf');
        expect(cleanFileName('a\u0000b\n.txt')).toBe('ab.txt');
        const long = cleanFileName(`${'x'.repeat(400)}.docx`);
        expect(long).toHaveLength(255);
        expect(long.endsWith('.docx')).toBe(true);
        expect(cleanFileName('   ')).toBe('file');
    });
});
