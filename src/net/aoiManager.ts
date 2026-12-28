import type { ChunkKey, Vec3 } from '../types/protocol';
import { CHUNK_HYSTERESIS, CHUNK_SIZE, chunkAt, chunkCenter, chunkKey, isChunkKey, parseChunkKey } from '../types/world';

/** 3×3 滑动窗口（世界边缘处会少于 9 个） */
export const windowAround = (center: ChunkKey): ChunkKey[] => {
  const [cx, cz] = parseChunkKey(center);
  const offsets = [-1, 0, 1];
  return offsets.flatMap((dx) => offsets.map((dz) => chunkKey(cx + dx, cz + dz))).filter(isChunkKey);
};

/** 只有越过边界超过滞回距离才切换，防止在交界处来回抖动 */
export const resolveChunk = (current: ChunkKey, pos: Pick<Vec3, 'x' | 'z'>): ChunkKey => {
  const center = chunkCenter(current);
  const reach = CHUNK_SIZE / 2 + CHUNK_HYSTERESIS;
  const isInside = Math.abs(pos.x - center.x) <= reach && Math.abs(pos.z - center.z) <= reach;
  return isInside ? current : chunkAt(pos);
};

export interface AoiChange {
  current: ChunkKey;
  window: ChunkKey[];
  entered: ChunkKey[];
  left: ChunkKey[];
}

export const createAoiManager = (onChange: (change: AoiChange) => void) => {
  let current: ChunkKey | null = null;
  let window: ChunkKey[] = [];
  return {
    current: (): ChunkKey => current ?? '0_0',
    window: (): readonly ChunkKey[] => window,
    update: (pos: Pick<Vec3, 'x' | 'z'>) => {
      const next = current ? resolveChunk(current, pos) : chunkAt(pos);
      if (next === current) return;
      const nextWindow = windowAround(next);
      const change: AoiChange = {
        current: next,
        window: nextWindow,
        entered: nextWindow.filter((k) => !window.includes(k)),
        left: window.filter((k) => !nextWindow.includes(k)),
      };
      current = next;
      window = nextWindow;
      onChange(change);
    },
  };
};
