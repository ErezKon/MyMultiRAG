import { Router } from 'express';
import { currentUser } from '../auth/auth.middleware';
import { parseInput } from '../utils/validate';
import * as agents from './agents.service';

/** `/api/agents` CRUD (A5), scoped to the caller's own agents. File routes live in `files/files.routes.ts`. */
export function agentsRouter(): Router {
    const router = Router();

    router.get('/', async (req, res) => {
        res.json(await agents.listAgents(currentUser(req).email));
    });

    router.post('/', async (req, res) => {
        const input = parseInput(agents.CreateAgentBody, req.body);
        res.status(201).json(await agents.createAgent(currentUser(req).email, input));
    });

    router.get('/:id', async (req, res) => {
        res.json(await agents.getAgent(currentUser(req).email, req.params.id));
    });

    router.patch('/:id', async (req, res) => {
        const input = parseInput(agents.UpdateAgentBody, req.body);
        res.json(await agents.updateAgent(currentUser(req).email, req.params.id, input));
    });

    router.delete('/:id', async (req, res) => {
        await agents.deleteAgent(currentUser(req).email, req.params.id);
        res.status(204).end();
    });

    return router;
}
