import { VrVisual, removeVisual, upsertVisual } from '../../shared/vr/visuals.js';

/**
 * In-memory store for VR spatial visuals pushed by OpenCode agents or the
 * Voice Manager while working. Visuals are ephemeral stage items for attached
 * VR headsets rather than persisted board tasks.
 */
export class VrVisualStore {
  private visuals: VrVisual[] = [];

  list(): VrVisual[] {
    return [...this.visuals];
  }

  get(id: string): VrVisual | undefined {
    return this.visuals.find((item) => item.id === id);
  }

  upsert(visual: VrVisual): { visual: VrVisual; updated: boolean } {
    const updated = this.visuals.some((item) => item.id === visual.id);
    this.visuals = upsertVisual(this.visuals, visual);
    return { visual, updated };
  }

  remove(id: string): boolean {
    const result = removeVisual(this.visuals, id);
    this.visuals = result.visuals;
    return result.removed;
  }

  clear(): void {
    this.visuals = [];
  }
}

export const vrVisualStore = new VrVisualStore();
