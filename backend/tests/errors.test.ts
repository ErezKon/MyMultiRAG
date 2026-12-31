import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import { createApp } from '../src/app';
import { AppError, errorMiddleware, notFoundHandler } from '../src/utils/errors';
import { assertObjectId } from '../src/utils/object-id';
import { parseInput } from '../src/utils/validate';

function appThrowing(err: unknown) {
    const app = express();
    app.use(express.json({ limit: '10b' }));
    app.get('/boom', async () => {
        throw err;
    });
    app.post('/echo', (req, res) => {
        res.json(req.body);
    });
    app.use(notFoundHandler);
    app.use(errorMiddleware);
    return app;
}

describe('error middleware', () => {
    it('maps AppError (thrown from an async handler) to the A5 shape', async () => {
        const res = await request(appThrowing(new AppError(409, 'DUPLICATE_NAME', 'Name taken'))).get('/boom');
        expect(res.status).toBe(409);
        expect(res.body).toEqual({ error: { code: 'DUPLICATE_NAME', message: 'Name taken' } });
    });

    it('hides internal errors and never leaks stacks', async () => {
        const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const res = await request(appThrowing(new Error('secret db detail'))).get('/boom');
        expect(res.status).toBe(500);
        expect(res.body).toEqual({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
        expect(res.text).not.toMatch(/secret|at /);
        expect(logged).toHaveBeenCalledTimes(1); // logged server-side only
    });

    it('maps zod errors to 400 VALIDATION_ERROR', async () => {
        const zerr = z.object({ name: z.string() }).safeParse({}).error;
        const res = await request(appThrowing(zerr)).get('/boom');
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect(res.body.error.message).toMatch(/name/);
    });

    it('maps malformed and oversize JSON bodies', async () => {
        const app = appThrowing(null);
        const bad = await request(app).post('/echo').set('Content-Type', 'application/json').send('{"a":');
        expect(bad.status).toBe(400);
        expect(bad.body.error.code).toBe('INVALID_JSON');
        const big = await request(app).post('/echo').send({ text: 'x'.repeat(100) });
        expect(big.status).toBe(413);
        expect(big.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    });

    it('returns 404 in the error shape for unknown routes', async () => {
        const res = await request(appThrowing(null)).get('/nope');
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
    });
});

describe('validation helpers', () => {
    it('assertObjectId accepts 24-hex ids and rejects others with 400 INVALID_ID', () => {
        expect(assertObjectId('64b7f0c2a1b2c3d4e5f60718').toHexString()).toBe('64b7f0c2a1b2c3d4e5f60718');
        for (const bad of ['', 'abc', '64b7f0c2a1b2c3d4e5f6071z', 'aaaaaaaaaaaa', { $gt: '' }, undefined]) {
            expect(() => assertObjectId(bad, 'agent id')).toThrow(expect.objectContaining({ status: 400, code: 'INVALID_ID' }));
        }
    });

    it('parseInput throws 400 VALIDATION_ERROR with field names', () => {
        expect(() => parseInput(z.object({ name: z.string().min(1) }), { name: '' })).toThrow(
            expect.objectContaining({ status: 400, code: 'VALIDATION_ERROR' }),
        );
    });
});

describe('public endpoints', () => {
    const app = createApp();

    it('GET /api/health reports status without a cookie', async () => {
        const res = await request(app).get('/api/health');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'ok', mongo: 'down', embeddings: 'loading' });
    });

    it('GET /api/config/public exposes only public settings', async () => {
        const res = await request(app).get('/api/config/public');
        expect(res.status).toBe(200);
        // tests/setup.ts sets MAX_UPLOAD_MB=1 and MAX_FILES_PER_UPLOAD=3.
        expect(res.body).toMatchObject({ googleClientId: 'test-client-id.apps.googleusercontent.com', googlePickerApiKey: '', googleAppId: '', driveEnabled: false, maxUploadMb: 1, maxFilesPerUpload: 3 });
        expect(res.body.acceptedExtensions).toEqual(expect.arrayContaining(['.pdf', '.docx', '.xlsx', '.xls', '.csv', '.txt', '.md', '.png', '.jpg', '.jpeg', '.webp', '.gif']));
        expect(res.body.acceptedExtensions).toHaveLength(12);
        expect(JSON.stringify(res.body)).not.toMatch(/SESSION|secret|password/i);
    });

    it('driveEnabled is true only when both the Picker key and the app id are set', async () => {
        process.env.GOOGLE_PICKER_API_KEY = 'pk';
        process.env.GOOGLE_APP_ID = '123';
        try {
            await jest.isolateModulesAsync(async () => {
                const { createApp: fresh } = await import('../src/app');
                const res = await request(fresh()).get('/api/config/public');
                expect(res.body).toMatchObject({ driveEnabled: true, googlePickerApiKey: 'pk', googleAppId: '123' });
            });
        } finally {
            delete process.env.GOOGLE_PICKER_API_KEY;
            delete process.env.GOOGLE_APP_ID;
        }
    });

    it('sets security headers and hides x-powered-by', async () => {
        const res = await request(app).get('/api/health');
        expect(res.headers['x-powered-by']).toBeUndefined();
        expect(res.headers['x-content-type-options']).toBe('nosniff');
    });
});
