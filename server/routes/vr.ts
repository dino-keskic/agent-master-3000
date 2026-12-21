import { Express, Request, Response } from 'express';
import { newId } from '../../shared/ids.js';
import { normalizeVisualInput } from '../../shared/vr/visuals.js';
import { IdParams } from '../http/app.js';
import { BoardPublisher } from '../live/publisher.js';
import { VrVisualStore, vrVisualStore } from '../vr/visualStore.js';
import { RouteContext } from './context.js';

/**
 * Spatial visuals stage routes for Meta Quest VR headsets.
 *
 * Agents and the Voice Manager publish 3D graphs, code diffs, charts,
 * checklists, and briefing cards here so connected headsets render them
 * live over WebSocket while talking or working.
 */

export interface VrRouteDeps {
  publisher: Pick<BoardPublisher, 'vrVisualUpdated' | 'vrVisualDismissed' | 'vrVisualsCleared'>;
}

export function registerVrRoutes(
  app: Express,
  ctx: Pick<RouteContext, 'publisher'> | VrRouteDeps,
  store: VrVisualStore = vrVisualStore
): void {
  app.get('/api/vr/visuals', (_req: Request, res: Response) => {
    res.json({ visuals: store.list() });
  });

  app.post('/api/vr/visuals', (req: Request, res: Response) => {
    const normalized = normalizeVisualInput(req.body, Date.now(), newId());
    if (!normalized.ok) {
      return res.status(400).json({ error: normalized.error });
    }
    const { visual, updated } = store.upsert(normalized.visual);
    ctx.publisher.vrVisualUpdated(visual);
    return res.status(updated ? 200 : 201).json({ visual });
  });

  app.delete('/api/vr/visuals/:id', (req: Request<IdParams>, res: Response) => {
    const id = req.params.id;
    if (!store.remove(id)) {
      return res.status(404).json({ error: `Visual ${id} not found` });
    }
    ctx.publisher.vrVisualDismissed(id);
    return res.json({ ok: true, id });
  });

  app.delete('/api/vr/visuals', (_req: Request, res: Response) => {
    store.clear();
    ctx.publisher.vrVisualsCleared();
    return res.json({ ok: true });
  });
}
