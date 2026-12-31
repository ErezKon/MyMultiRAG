import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { config } from '../src/config';
import * as storage from '../src/files/storage.service';

const AGENT = '64b7f0c2a1b2c3d4e5f60718';
const FILE = '64b7f0c2a1b2c3d4e5f60719';
const root = path.resolve(config.UPLOAD_DIR);

describe('storage.service', () => {
    it('lays files out as <UPLOAD_DIR>/<agentId>/<fileId><ext>', () => {
        expect(storage.pathFor(AGENT, FILE, '.txt')).toBe(path.join(root, AGENT, `${FILE}.txt`));
    });

    it('rejects path-escape attempts with 400 INVALID_PATH', () => {
        const attempts: Array<() => unknown> = [
            () => storage.pathFor('..', FILE, '.txt'),
            () => storage.pathFor('../etc', FILE, '.txt'),
            () => storage.pathFor(AGENT, '../../x', '.txt'),
            () => storage.pathFor(AGENT, FILE, '/../../evil'),
            () => storage.pathFor(AGENT, FILE, '.TXT'),
            () => storage.pathFor('', FILE, '.txt'),
            () => storage.pathFor('a/b', FILE, '.txt'),
            () => storage.agentDir('..'),
            () => storage.agentDir(''),
        ];
        for (const attempt of attempts) {
            expect(attempt).toThrow(expect.objectContaining({ status: 400, code: 'INVALID_PATH' }));
        }
    });

    it('removeAgentDir refuses to delete UPLOAD_DIR itself or its parent', async () => {
        await storage.saveBuffer(AGENT, FILE, '.txt', Buffer.from('keep'));
        await expect(storage.removeAgentDir('..')).rejects.toMatchObject({ code: 'INVALID_PATH' });
        await expect(storage.removeAgentDir('')).rejects.toMatchObject({ code: 'INVALID_PATH' });
        expect(fs.existsSync(storage.pathFor(AGENT, FILE, '.txt'))).toBe(true);
    });

    it('saves, removes and removes agent directories (creating them on demand)', async () => {
        const other = '64b7f0c2a1b2c3d4e5f60720';
        const p = await storage.saveBuffer(other, FILE, '.md', Buffer.from('# hi'));
        expect(fs.readFileSync(p, 'utf8')).toBe('# hi');
        await storage.remove(other, FILE, '.md');
        expect(fs.existsSync(p)).toBe(false);
        await storage.remove(other, FILE, '.md'); // idempotent
        await storage.saveBuffer(other, FILE, '.md', Buffer.from('again'));
        await storage.removeAgentDir(other);
        expect(fs.existsSync(path.join(root, other))).toBe(false);
    });

    it('saveStream enforces the byte limit and removes the partial file', async () => {
        const big = Readable.from([Buffer.alloc(600), Buffer.alloc(600)]);
        await expect(storage.saveStream(AGENT, FILE, '.pdf', big, 1000)).rejects.toMatchObject({ status: 413, code: 'FILE_TOO_LARGE' });
        expect(fs.existsSync(storage.pathFor(AGENT, FILE, '.pdf'))).toBe(false);

        const ok = Readable.from([Buffer.from('abc'), Buffer.from('def')]);
        await expect(storage.saveStream(AGENT, FILE, '.pdf', ok, 1000)).resolves.toBe(6);
        expect(fs.readFileSync(storage.pathFor(AGENT, FILE, '.pdf'), 'utf8')).toBe('abcdef');
    });

    it('moveIn moves a staged temp file into place', async () => {
        const tmp = path.join(await storage.tempDir(), 'staged');
        fs.writeFileSync(tmp, 'staged');
        const target = await storage.moveIn(tmp, AGENT, FILE, '.csv');
        expect(fs.readFileSync(target, 'utf8')).toBe('staged');
        expect(fs.existsSync(tmp)).toBe(false);
        expect(tmp.startsWith(path.join(root, '.tmp'))).toBe(true);
    });
});
