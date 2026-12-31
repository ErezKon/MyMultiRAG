import { Router } from 'express';
import { currentUser } from '../auth/auth.middleware';
import { parseInput } from '../utils/validate';
import * as conversations from './conversations.service';

/** `/api/conversations` CRUD + search (A5), always scoped to the signed-in user's email. */
export function conversationsRouter(): Router {
    const router = Router();

    router.get('/', async (req, res) => {
        const query = parseInput(conversations.ListQuery, req.query);
        res.json(await conversations.listConversations(currentUser(req).email, query));
    });

    router.post('/', async (req, res) => {
        const input = parseInput(conversations.CreateBody, req.body);
        res.status(201).json(await conversations.createConversation(currentUser(req).email, input));
    });

    router.get('/:id', async (req, res) => {
        res.json(await conversations.getConversationWithMessages(currentUser(req).email, req.params.id));
    });

    router.patch('/:id', async (req, res) => {
        const input = parseInput(conversations.UpdateBody, req.body);
        res.json(await conversations.updateConversation(currentUser(req).email, req.params.id, input));
    });

    router.delete('/:id', async (req, res) => {
        await conversations.deleteConversation(currentUser(req).email, req.params.id);
        res.status(204).end();
    });

    return router;
}
