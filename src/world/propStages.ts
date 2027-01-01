import { ageOf, stageAt, wearAt } from '../state/decay';
import type { ChunkKey, PlacedProp } from '../types/protocol';
import { chunkAt } from '../types/world';

/** 摆件此刻的样子。worn 分档，避免颜色每变一点就重建几何 */
export type Look = 'blueprint' | 'fresh' | 'worn' | 'phantom' | 'forgotten';
export const WEAR_STEPS = 5;
export const MORPH_MS = 1_600;

export interface StagedProp {
  prop: PlacedProp;
  look: Look;
  /** 0–1，仅 worn 有意义 */
  wear: number;
  /** 正在实体与虚影之间过渡 */
  morph: { isAppearing: boolean; at: number } | null;
}

export const lookOf = (prop: PlacedProp): Pick<StagedProp, 'look' | 'wear'> => {
  if (prop.activationState === 'blueprint') return { look: 'blueprint', wear: 0 };
  const age = ageOf(prop);
  const stage = stageAt(age);
  if (stage !== 'weathered') return { look: stage, wear: 0 };
  return { look: 'worn', wear: Math.ceil(wearAt(age) * WEAR_STEPS) / WEAR_STEPS };
};

export const isSolid = (look: Look): boolean => look === 'fresh' || look === 'worn';

const signatureOf = ({ prop: p, look, wear, morph }: StagedProp) =>
  `${p.id}:${look}${wear}:${morph ? Number(morph.isAppearing) : '-'}:${p.pos.x},${p.pos.z},${p.rotY}:${p.colorHex}:${p.activityKind ?? ''}:${p.text ?? ''}`;

export interface ChunkStage {
  chunk: ChunkKey;
  signature: string;
  props: StagedProp[];
}

/** 逐区块比对外观签名；没有变化的区块沿用旧对象，渲染层据此跳过重建 */
export const createStager = () => {
  const solidity = new Map<string, boolean>();
  const morphs = new Map<string, NonNullable<StagedProp['morph']>>();
  let previous = new Map<ChunkKey, ChunkStage>();

  const stage = (prop: PlacedProp, now: number): StagedProp => {
    const { look, wear } = lookOf(prop);
    const wasSolid = solidity.get(prop.id);
    if (wasSolid !== undefined && wasSolid !== isSolid(look)) morphs.set(prop.id, { isAppearing: isSolid(look), at: now });
    solidity.set(prop.id, isSolid(look));
    const morph = morphs.get(prop.id);
    if (morph && now - morph.at >= MORPH_MS) morphs.delete(prop.id);
    return { prop, look, wear, morph: morphs.get(prop.id) ?? null };
  };

  return (props: readonly PlacedProp[], now: number): { stages: ChunkStage[]; hasChanged: boolean } => {
    const grouped = new Map<ChunkKey, StagedProp[]>();
    for (const prop of props) {
      const key = chunkAt(prop.pos);
      const list = grouped.get(key) ?? [];
      list.push(stage(prop, now));
      grouped.set(key, list);
    }
    const alive = new Set(props.map((p) => p.id));
    for (const id of solidity.keys()) if (!alive.has(id)) solidity.delete(id);
    const next = new Map([...grouped].map(([chunk, list]) => {
      const signature = list.map(signatureOf).join('|');
      const prev = previous.get(chunk);
      return [chunk, prev?.signature === signature ? prev : { chunk, signature, props: list }] as const;
    }));
    const hasChanged = next.size !== previous.size || [...next].some(([key, value]) => previous.get(key) !== value);
    previous = next;
    return { stages: [...next.values()], hasChanged };
  };
};
