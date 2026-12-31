import type { SemanticLandmark } from '../../packages/core/src/protocol/landmarks';

export interface LandmarkDirectoryRow {
  id: string;
  kind: string;
  source: SemanticLandmark['source'];
  canonicalName: string | null;
  aliasNames: string[];
  aliases: Array<{ by: string; name: string }>;
  status: SemanticLandmark['status'];
  isDestroyed: boolean;
  x: number;
  z: number;
  ruinX?: number;
  ruinZ?: number;
}

/** Pure browser directory projection: surfaces aliases and preserved destroyed tombstones. */
export const buildLandmarkDirectory = (
  landmarks: readonly SemanticLandmark[],
  opts: { includeDestroyed?: boolean } = {},
): LandmarkDirectoryRow[] => {
  const includeDestroyed = opts.includeDestroyed ?? true;
  const rows: LandmarkDirectoryRow[] = [];
  for (const lm of landmarks) {
    const isDestroyed = lm.status === 'destroyed';
    if (isDestroyed && !includeDestroyed) continue;
    const aliases = Object.entries(lm.aliases)
      .filter(([, name]) => typeof name === 'string' && name.trim().length > 0)
      .map(([by, name]) => ({ by, name }));
    rows.push({
      id: lm.id,
      kind: lm.kind,
      source: lm.source,
      canonicalName: lm.canonical_name,
      aliasNames: aliases.map((a) => a.name),
      aliases,
      status: lm.status,
      isDestroyed,
      x: Math.round(lm.pos.x * 10) / 10,
      z: Math.round(lm.pos.z * 10) / 10,
      ...(isDestroyed && lm.ruin_pos ? { ruinX: Math.round(lm.ruin_pos.x * 10) / 10, ruinZ: Math.round(lm.ruin_pos.z * 10) / 10 } : {}),
    });
  }
  return rows.sort((a, b) =>
    Number(a.isDestroyed) - Number(b.isDestroyed) ||
    Number(a.canonicalName === null) - Number(b.canonicalName === null) ||
    a.kind.localeCompare(b.kind) ||
    a.id.localeCompare(b.id));
};
