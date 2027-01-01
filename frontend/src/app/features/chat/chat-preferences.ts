import { Injectable } from '@angular/core';

const AGENT_KEY = 'rag.chat.agentId';
const MODEL_KEY = 'rag.chat.model';
const REASONING_KEY = 'rag.chat.reasoning';
const WEB_SEARCH_KEY = 'rag.chat.webSearch';

/** Stored instead of an agent id when the last choice was the open chat. */
const OPEN_CHAT = 'open';

/** Last-used agent (or open chat), model and web-search setting, and the reasoning level per model, remembered in `localStorage` (storage errors are ignored). */
@Injectable({ providedIn: 'root' })
export class ChatPreferences {
    /** `null` = open chat; `undefined` = nothing remembered. */
    get agentId(): string | null | undefined {
        const stored = read(AGENT_KEY);
        return stored === OPEN_CHAT ? null : (stored ?? undefined);
    }

    set agentId(value: string | null) {
        write(AGENT_KEY, value ?? OPEN_CHAT);
    }

    get webSearch(): boolean {
        return read(WEB_SEARCH_KEY) === 'true';
    }

    set webSearch(on: boolean) {
        write(WEB_SEARCH_KEY, on ? 'true' : null);
    }

    get model(): string | null {
        return read(MODEL_KEY);
    }

    set model(value: string | null) {
        write(MODEL_KEY, value);
    }

    /** The level last chosen for this model; `null` = its default. */
    reasoningFor(modelId: string): string | null {
        return readMap(REASONING_KEY).get(modelId) ?? null;
    }

    setReasoning(modelId: string, level: string | null): void {
        const levels = readMap(REASONING_KEY);
        if (level) levels.set(modelId, level);
        else levels.delete(modelId);
        write(REASONING_KEY, levels.size ? JSON.stringify(Object.fromEntries(levels)) : null);
    }
}

function read(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

/** A stored JSON object of strings; anything else counts as empty. */
function readMap(key: string): Map<string, string> {
    try {
        const parsed: unknown = JSON.parse(read(key) ?? '{}');
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return new Map();
        return new Map(Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string'));
    } catch {
        return new Map();
    }
}

function write(key: string, value: string | null): void {
    try {
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
    } catch {
        // private mode / storage disabled: preferences are just not remembered
    }
}
