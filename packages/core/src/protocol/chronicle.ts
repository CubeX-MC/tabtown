/**
 * Pure Read-Only Town Chronicle / Observer Feed types & formatters (zero DOM).
 * Follows the AT Protocol read/write separation pattern: never mutates Yjs state.
 */
import type { PeerId } from '../adapters/index.js';

export type ChronicleCategory = 'civic' | 'creations' | 'social' | 'checkpoints';

export interface ChronicleEntry {
  id: string;
  ts: number;
  category: ChronicleCategory;
  actorMasterId: PeerId | 'system';
  actorName: string;
  summary: string;
  verified: boolean;
  refId?: string;
  /** P1-23: structured copy key; UI localizes via t() at display time instead of storing English prose. */
  kind?: string;
  /** P1-23: parameters for the localized copy template. */
  params?: Readonly<Record<string, string | number>>;
}

export interface ChronicleMeta {
  chunk?: string;
  room?: string;
  generatedAt?: number;
}

/** Deduplicate entries by `id`, sort newest-first, and cap length deterministically. */
export const dedupeChronicle = (entries: readonly ChronicleEntry[], maxEntries = 200): ChronicleEntry[] => {
  const byId = new Map<string, ChronicleEntry>();
  for (const entry of entries) {
    const prev = byId.get(entry.id);
    if (!prev || entry.ts >= prev.ts) byId.set(entry.id, entry);
  }
  return [...byId.values()]
    .sort((a, b) => b.ts - a.ts || a.id.localeCompare(b.id))
    .slice(0, maxEntries);
};

export const exportChronicleJson = (entries: readonly ChronicleEntry[], meta: ChronicleMeta = {}): string =>
  JSON.stringify({
    format: 'tabtown-chronicle-v1',
    readOnly: true,
    generatedAt: meta.generatedAt ?? Date.now(),
    ...(meta.room && { room: meta.room }),
    ...(meta.chunk && { chunk: meta.chunk }),
    count: entries.length,
    entries,
  }, null, 2);

const CATEGORY_HEADING: Record<ChronicleCategory, string> = {
  civic: 'Civic & Votes',
  creations: 'Creations',
  social: 'Social & Claims',
  checkpoints: 'Checkpoints',
};

export const exportChronicleMarkdown = (entries: readonly ChronicleEntry[], meta: ChronicleMeta = {}): string => {
  const lines = [
    '# TabTown Chronicle',
    '',
    `- Read-only snapshot${meta.chunk ? ` · Chunk \`${meta.chunk}\`` : ''}${meta.room ? ` · Room \`${meta.room}\`` : ''}`,
    `- Generated: ${new Date(meta.generatedAt ?? Date.now()).toISOString()}`,
    `- Entries: ${entries.length}`,
    '',
  ];
  for (const e of entries) {
    const badge = e.verified ? '✓' : '·';
    const actor = e.actorMasterId === 'system' ? e.actorName : `${e.actorName} (\`${e.actorMasterId.slice(0, 8)}\`)`;
    lines.push(`- **${new Date(e.ts).toISOString().slice(11, 19)}** [${CATEGORY_HEADING[e.category]}] ${badge} **${actor}**: ${e.summary}`);
  }
  return lines.join('\n');
};
