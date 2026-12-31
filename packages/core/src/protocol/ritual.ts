/** Pure blueprint resonance tracker shared by browser and daemon. Zero DOM / zero Node. */
export const RITUAL_PULSE_MS = 1_000;
export const RITUAL_REMOTE_TTL_MS = 2_600;
export const RITUAL_LOCAL_TTL_MS = 400;
export const RITUAL_POSITION_SLACK_M = 2;
export const RITUAL_FALLBACK_MS = 2_000;

export const createRitualTracker = () => {
  const seen = new Map<string, Map<string, number>>();
  const fullSince = new Map<string, number>();
  return {
    pulse: (propId: string, actorId: string, until: number) => {
      const present = seen.get(propId) ?? new Map<string, number>();
      present.set(actorId, Math.max(until, present.get(actorId) ?? 0));
      seen.set(propId, present);
    },
    leave: (propId: string, actorId: string) => void seen.get(propId)?.delete(actorId),
    read: (propId: string, required: number, now: number): { present: string[]; heldMs: number } => {
      const entries = seen.get(propId);
      for (const [id, until] of entries ?? []) if (until <= now) entries!.delete(id);
      const present = [...(entries?.keys() ?? [])].sort();
      if (present.length < required) {
        fullSince.delete(propId);
        return { present, heldMs: 0 };
      }
      const since = fullSince.get(propId) ?? now;
      fullSince.set(propId, since);
      return { present, heldMs: now - since };
    },
    forget: (propId: string) => {
      seen.delete(propId);
      fullSince.delete(propId);
    },
  };
};
