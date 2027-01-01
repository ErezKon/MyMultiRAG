import type { Routes, UrlMatchResult, UrlSegment } from '@angular/router';
import { authGuard, guestGuard } from './core/auth/auth.guard';

/**
 * Matches `chat` and `chat/:conversationId` with **one** route, so moving from a blank chat to
 * `/chat/<new id>` after the first message reuses the page instead of re-creating it mid-stream.
 */
export function chatMatcher(segments: UrlSegment[]): UrlMatchResult | null {
    if (segments[0]?.path !== 'chat' || segments.length > 2) return null;
    return { consumed: segments, posParams: segments[1] ? { conversationId: segments[1] } : {} };
}

export const routes: Routes = [
    {
        path: 'login',
        canActivate: [guestGuard],
        title: 'Sign in · MyMultiRAG',
        loadComponent: () => import('./features/login/login-page/login-page').then((m) => m.LoginPage),
    },
    {
        path: '',
        canActivate: [authGuard],
        loadComponent: () => import('./layout/shell/shell').then((m) => m.Shell),
        children: [
            { path: '', pathMatch: 'full', redirectTo: 'chat' },
            {
                matcher: chatMatcher,
                title: 'Chat · MyMultiRAG',
                loadComponent: () => import('./features/chat/chat-page/chat-page').then((m) => m.ChatPage),
            },
            {
                path: 'agents',
                title: 'Agents · MyMultiRAG',
                loadComponent: () => import('./features/agents/agents-list-page/agents-list-page').then((m) => m.AgentsListPage),
            },
            {
                path: 'agents/new',
                title: 'New agent · MyMultiRAG',
                loadComponent: () => import('./features/agents/agent-edit-page/agent-edit-page').then((m) => m.AgentEditPage),
            },
            {
                path: 'agents/:id',
                title: 'Agent · MyMultiRAG',
                loadComponent: () => import('./features/agents/agent-edit-page/agent-edit-page').then((m) => m.AgentEditPage),
            },
            {
                path: 'models',
                title: 'Models · MyMultiRAG',
                loadComponent: () => import('./features/models/models-page/models-page').then((m) => m.ModelsPage),
            },
        ],
    },
    { path: '**', redirectTo: 'chat' },
];
