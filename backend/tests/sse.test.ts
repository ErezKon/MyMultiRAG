import express from 'express';
import request from 'supertest';
import { openSse } from '../src/chat/sse';
import { safeErrorMessage, makeTitle } from '../src/chat/chat.service';

describe('openSse', () => {
    it('sets A5 headers, writes one-line JSON events and periodic ping comments', async () => {
        const app = express();
        app.get('/s', async (_req, res) => {
            const sse = openSse(res, 20);
            sse.send('token', { text: 'שורה\nשנייה' });
            await new Promise((r) => setTimeout(r, 70));
            sse.comment('hello\nworld');
            sse.close();
            sse.send('done', {}); // no-op after close
            expect(sse.open).toBe(false);
        });
        const res = await request(app)
            .get('/s')
            .buffer(true)
            .parse((r, cb) => {
                let d = '';
                r.setEncoding('utf8');
                r.on('data', (c: string) => (d += c));
                r.on('end', () => cb(null, d));
            });
        expect(res.headers['content-type']).toBe('text/event-stream; charset=utf-8');
        expect(res.headers['cache-control']).toBe('no-cache, no-transform');
        expect(res.headers['x-accel-buffering']).toBe('no');
        const body = res.body as string;
        expect(body.startsWith('event: token\ndata: {"text":"שורה\\nשנייה"}\n\n')).toBe(true);
        expect(body).toContain(': ping\n\n');
        expect(body).toContain(': hello world\n\n');
        expect(body).not.toContain('event: done');
    });
});

describe('chat helpers', () => {
    it('makeTitle collapses whitespace and keeps the first 60 characters', () => {
        expect(makeTitle('  שלום \n\n עולם ')).toBe('שלום עולם');
        expect(makeTitle('a'.repeat(80))).toHaveLength(60);
        expect(makeTitle('   ')).toBe('New chat');
    });

    it('safeErrorMessage maps provider errors to safe text', () => {
        expect(safeErrorMessage(Object.assign(new Error('bad key sk-1'), { status: 401 }), 'openai')).toBe('The OpenAI API key was rejected');
        expect(safeErrorMessage({ lc_error_code: 'MODEL_AUTHENTICATION', message: 'x' }, 'anthropic')).toBe('The Anthropic API key was rejected');
        expect(safeErrorMessage(new Error('[400 Bad Request] API key not valid. Please pass a valid API key.'), 'google')).toBe('The Google Gemini API key was rejected');
        expect(safeErrorMessage(Object.assign(new Error('400 bad effort: internal detail'), { status: 400 }), 'openai')).toBe('The OpenAI request was rejected; try another model or reasoning level');
        const noSearch = 'This model cannot use web search; turn it off or pick another model';
        expect(safeErrorMessage({ status: 400, message: "400 Hosted tool 'web_search' is not supported with gpt-test-a" }, 'openai')).toBe(noSearch);
        expect(safeErrorMessage({ statusCode: 400, message: 'Search as a tool is not enabled for this model' }, 'google')).toBe(noSearch);
        expect(safeErrorMessage({ status: 400, message: 'tool search_documents: bad schema' }, 'openai')).toMatch(/request was rejected/);
        expect(safeErrorMessage({ status: 429 }, 'google')).toMatch(/rate limit/);
        expect(safeErrorMessage({ statusCode: 429 }, 'google')).toMatch(/rate limit/);
        expect(safeErrorMessage({ statusCode: 400, message: 'internal detail' }, 'google')).toMatch(/^The Google Gemini request was rejected/);
        expect(safeErrorMessage({ statusCode: 403 }, 'google')).toBe('The Google Gemini API key was rejected');
        expect(safeErrorMessage({ name: 'GraphRecursionError' }, 'google')).toMatch(/too many steps/);
        expect(safeErrorMessage(new Error('Request timed out.'), 'openai')).toMatch(/timed out/);
        expect(safeErrorMessage(new Error('boom: internal detail'), 'openai')).toBe('The OpenAI request failed; please try again');
    });
});
