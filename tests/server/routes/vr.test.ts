import test from 'node:test';
import assert from 'node:assert';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { VrVisual } from '../../../shared/vr/visuals.js';
import { registerVrRoutes } from '../../../server/routes/vr.js';
import { VrVisualStore } from '../../../server/vr/visualStore.js';

test('GET/POST/DELETE /api/vr/visuals validates, broadcasts, updates in place, and clears', async (t) => {
  const events: { type: string; id?: string; title?: string }[] = [];
  const fakePublisher = {
    vrVisualUpdated(visual: VrVisual) {
      events.push({ type: 'VR_VISUAL_UPDATED', id: visual.id, title: visual.title });
    },
    vrVisualDismissed(visualId: string) {
      events.push({ type: 'VR_VISUAL_DISMISSED', id: visualId });
    },
    vrVisualsCleared() {
      events.push({ type: 'VR_VISUALS_CLEARED' });
    }
  };

  const store = new VrVisualStore();
  const app = express();
  app.use(express.json());
  registerVrRoutes(app, { publisher: fakePublisher }, store);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => server.close());

  const badRes = await fetch(`${base}/api/vr/visuals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'graph', title: 'Missing nodes' })
  });
  assert.equal(badRes.status, 400);

  const createRes = await fetch(`${base}/api/vr/visuals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'arch-1',
      kind: 'graph',
      title: 'System Graph v1',
      graph: { nodes: [{ id: 'a', label: 'Server' }, { id: 'b', label: 'Quest' }], edges: [{ from: 'a', to: 'b' }] }
    })
  });
  assert.equal(createRes.status, 201);

  const updateRes = await fetch(`${base}/api/vr/visuals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: 'arch-1',
      kind: 'graph',
      title: 'System Graph v2',
      graph: { nodes: [{ id: 'a', label: 'Server' }] }
    })
  });
  assert.equal(updateRes.status, 200);

  const listRes = await fetch(`${base}/api/vr/visuals`);
  assert.equal(listRes.status, 200);
  const listed = (await listRes.json()) as { visuals: VrVisual[] };
  assert.equal(listed.visuals.length, 1);
  assert.equal(listed.visuals[0]?.title, 'System Graph v2');

  const notFoundRes = await fetch(`${base}/api/vr/visuals/unknown`, { method: 'DELETE' });
  assert.equal(notFoundRes.status, 404);

  const delOneRes = await fetch(`${base}/api/vr/visuals/arch-1`, { method: 'DELETE' });
  assert.equal(delOneRes.status, 200);

  await fetch(`${base}/api/vr/visuals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'card', title: 'Summary', summary: 'All good' })
  });
  const clearRes = await fetch(`${base}/api/vr/visuals`, { method: 'DELETE' });
  assert.equal(clearRes.status, 200);
  assert.equal(store.list().length, 0);

  assert.deepStrictEqual(events, [
    { type: 'VR_VISUAL_UPDATED', id: 'arch-1', title: 'System Graph v1' },
    { type: 'VR_VISUAL_UPDATED', id: 'arch-1', title: 'System Graph v2' },
    { type: 'VR_VISUAL_DISMISSED', id: 'arch-1' },
    { type: 'VR_VISUAL_UPDATED', id: events[3]?.id, title: 'Summary' },
    { type: 'VR_VISUALS_CLEARED' }
  ]);
});
