import { Router } from 'express';
import { parseInput } from '../utils/validate';
import * as agents from './agents.service';

/** `/api/agents` CRUD (A5). File routes live in `files/files.routes.ts`. */
export function agentsRouter(): Router {
    const router = Router();

    router.get('/', async (_req, res) => {
        res.json(await agents.listAgents());
    });

    router.post('/', async (req, res) => {
        const input = parseInput(agents.CreateAgentBody, req.body);
        res.status(201).json(await agents.createAgent(input));
    });

    router.get('/:id', async (req, res) => {
        res.json(await agents.getAgent(req.params.id));
    });

    router.patch('/:id', async (req, res) => {
        const input = parseInput(agents.UpdateAgentBody, req.body);
        res.json(await agents.updateAgent(req.params.id, input));
    });

    router.delete('/:id', async (req, res) => {
        await agents.deleteAgent(req.params.id);
        res.status(204).end();
    });

    return router;
}
