import { Injectable } from '@angular/core';

const AGENT_KEY = 'rag.chat.agentId';
const MODEL_KEY = 'rag.chat.model';

/** Last-used agent and model, remembered in `localStorage` (storage errors are ignored). */
@Injectable({ providedIn: 'root' })
export class ChatPreferences {
    get agentId(): string | null {
        return read(AGENT_KEY);
    }

    set agentId(value: string | null) {
        write(AGENT_KEY, value);
    }

    get model(): string | null {
        return read(MODEL_KEY);
    }

    set model(value: string | null) {
        write(MODEL_KEY, value);
    }
}

function read(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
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
