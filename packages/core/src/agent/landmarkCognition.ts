import type { Vec3 } from '../adapters/index.js';
import type { SemanticLandmark } from '../protocol/landmarks.js';
import { fenceWorldText } from '../protocol/v2_1.js';

/**
 * Per-agent local cognitive landmark store separating Yjs world truth
 * from the bounded subset injected into each citizen's LLM context.
 * Only includes landmarks that are:
 *  - currently visible within sight range,
 *  - previously visited or built by this citizen, OR
 *  - heard/read in dialogue or bulletin notes.
 * Strictly zero DOM, zero Three.js, zero Node-only imports.
 */
export type LandmarkKnowledgeSource = 'seen' | 'visited' | 'built' | 'heard' | 'board';

export interface KnownLandmarkEntry {
  id: string;
  sources: LandmarkKnowledgeSource[];
  lastSeenAt: number;
  heardName?: string;
}

export interface KnownLandmarkBrief {
  id: string;
  name: string;
  kind: string;
  status: 'active' | 'destroyed';
  dist: number;
  sources: LandmarkKnowledgeSource[];
  x: number;
  z: number;
}

export const DEFAULT_LANDMARK_SIGHT_M = 28;
export const MAX_PROMPT_LANDMARKS = 12;
export const MAX_KNOWN_LANDMARKS = 128;
export const DESTROYED_LANDMARK_TTL_MS = 30 * 60_000;

export const createKnownLandmarkStore = (initial: readonly KnownLandmarkEntry[] = []) => {
  const entries = new Map<string, KnownLandmarkEntry>();
  for (const e of initial) {
    entries.set(e.id, { id: e.id, sources: [...e.sources], lastSeenAt: e.lastSeenAt, ...(e.heardName ? { heardName: e.heardName } : {}) });
  }

  const record = (id: string, source: LandmarkKnowledgeSource, now: number, heardName?: string) => {
    const cur = entries.get(id);
    if (!cur) {
      entries.set(id, { id, sources: [source], lastSeenAt: now, ...(heardName ? { heardName } : {}) });
      return;
    }
    if (!cur.sources.includes(source)) cur.sources.push(source);
    cur.lastSeenAt = Math.max(cur.lastSeenAt, now);
    if (heardName && !cur.heardName) cur.heardName = heardName;
  };

  /** Bounded local memory: expire long-destroyed landmarks and evict oldest knowledge beyond capacity. */
  const prune = (
    worldLandmarks: readonly SemanticLandmark[] = [],
    opts: { now?: number; maxEntries?: number; destroyedTtlMs?: number } = {},
  ): number => {
    const now = opts.now ?? Date.now();
    const maxEntries = Math.max(1, opts.maxEntries ?? MAX_KNOWN_LANDMARKS);
    const destroyedTtlMs = Math.max(0, opts.destroyedTtlMs ?? DESTROYED_LANDMARK_TTL_MS);
    const byId = new Map(worldLandmarks.map((l) => [l.id, l]));
    let removed = 0;
    for (const entry of [...entries.values()]) {
      const lm = byId.get(entry.id);
      if (lm?.status !== 'destroyed') continue;
      const destroyedAt = lm.destroyed_at ?? lm.updated_at;
      if (now - destroyedAt > destroyedTtlMs) {
        entries.delete(entry.id);
        removed += 1;
      }
    }
    if (entries.size > maxEntries) {
      const oldest = [...entries.values()]
        .sort((a, b) => a.lastSeenAt - b.lastSeenAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .slice(0, entries.size - maxEntries);
      for (const entry of oldest) {
        entries.delete(entry.id);
        removed += 1;
      }
    }
    return removed;
  };

  return {
    noteVisible: (landmarks: readonly SemanticLandmark[], pos: Pick<Vec3, 'x' | 'z'>, sightRangeM = DEFAULT_LANDMARK_SIGHT_M, now = Date.now()) => {
      for (const lm of landmarks) {
        if (lm.status !== 'active') continue;
        if (Math.hypot(lm.pos.x - pos.x, lm.pos.z - pos.z) <= sightRangeM) {
          record(lm.id, 'seen', now);
        }
      }
      prune(landmarks, { now });
    },
    noteVisited: (landmarkId: string, now = Date.now()) => record(landmarkId, 'visited', now),
    noteBuilt: (landmarkId: string, now = Date.now()) => record(landmarkId, 'built', now),
    noteMentionedInText: (
      text: string,
      worldLandmarks: readonly SemanticLandmark[],
      source: 'heard' | 'board',
      now = Date.now(),
    ): string[] => {
      const low = text.toLowerCase();
      if (!low.trim()) return [];
      const matched: string[] = [];
      for (const lm of worldLandmarks) {
        const names = [lm.canonical_name, ...Object.values(lm.aliases)].filter((n): n is string => Boolean(n && n.trim()));
        const hit = names.find((n) => low.includes(n.toLowerCase()));
        if (hit) {
          record(lm.id, source, now, hit);
          matched.push(lm.id);
        }
      }
      return matched;
    },
    has: (landmarkId: string) => entries.has(landmarkId),
    knownIds: () => [...entries.keys()],
    size: () => entries.size,
    prune,
    clear: () => { entries.clear(); },
    serialize: (): KnownLandmarkEntry[] => [...entries.values()].map((e) => ({ ...e, sources: [...e.sources] })),
    visibleForPrompt: (
      worldLandmarks: readonly SemanticLandmark[],
      selfPos: Pick<Vec3, 'x' | 'z'>,
      opts: { limit?: number; includeDestroyed?: boolean } = {},
    ): KnownLandmarkBrief[] => {
      const limit = opts.limit ?? MAX_PROMPT_LANDMARKS;
      const byId = new Map(worldLandmarks.map((l) => [l.id, l]));
      const list: KnownLandmarkBrief[] = [];
      for (const entry of entries.values()) {
        const lm = byId.get(entry.id);
        if (!lm) continue;
        if (!opts.includeDestroyed && lm.status === 'destroyed') continue;
        const label = lm.canonical_name ?? entry.heardName ?? lm.kind;
        list.push({
          id: lm.id,
          name: fenceWorldText('landmark', label, 32),
          kind: lm.kind,
          status: lm.status,
          dist: Math.round(Math.hypot(lm.pos.x - selfPos.x, lm.pos.z - selfPos.z) * 10) / 10,
          sources: [...entry.sources],
          x: Math.round(lm.pos.x * 10) / 10,
          z: Math.round(lm.pos.z * 10) / 10,
        });
      }
      // Prefer nearby active landmarks while keeping built/visited/heard items accessible.
      return list
        .sort((a, b) => (a.status === b.status ? a.dist - b.dist : a.status === 'active' ? -1 : 1))
        .slice(0, limit);
    },
  };
};

export type KnownLandmarkStore = ReturnType<typeof createKnownLandmarkStore>;
