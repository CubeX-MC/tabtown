import { memo, useEffect, useMemo } from 'react';
import { useTownStore } from '../state/useTownStore';
import { plotOriginOf, type PlotTag, type PlotView } from '../state/voxelSync';
import type { ChunkKey } from '../types/protocol';
import { createTextSprite, NAME_STYLE } from './textSprite';
import { VoxelLayer } from './VoxelLayer';

const TagLabel = ({ tag, x, z }: { tag: PlotTag; x: number; z: number }) => {
  const label = useMemo(() => createTextSprite(NAME_STYLE), []);
  useEffect(() => () => label.dispose(), [label]);
  label.set(tag.text);
  return <primitive object={label.sprite} position={[x + tag.x + 0.5, tag.y + 1.45, z + tag.z + 0.5]} />;
};

const Plot = memo(({ chunk, plot }: { chunk: ChunkKey; plot: PlotView }) => {
  const { x, z } = plotOriginOf(chunk);
  const origin = useMemo(() => [x, 0, z] as const, [x, z]);
  return (
    <>
      <VoxelLayer cells={plot.cells} origin={origin} />
      {plot.tags.map((tag) => <TagLabel key={`${tag.x},${tag.y},${tag.z}`} tag={tag} x={x} z={z} />)}
    </>
  );
});
Plot.displayName = 'Plot';

/** 视野内搭过方块的地块。木框画在区块的静态地形里，没搭过的地块不占绘制调用 */
export const PlotsLayer = () => {
  const plots = useTownStore((s) => s.plots);
  return <>{Object.entries(plots).map(([chunk, plot]) => <Plot key={chunk} chunk={chunk as ChunkKey} plot={plot} />)}</>;
};
