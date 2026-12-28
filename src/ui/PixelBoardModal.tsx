import { useEffect, useMemo, useRef, useState } from 'react';
import { useTown } from '../app/context';
import { showToast, useTownStore } from '../state/useTownStore';
import {
  emptyPixelBoard, floodFillPixel, paintPixel, pixelBoardChanges, pixelBoardFromVoxels,
  PIXEL_BOARD_SIZE, type PixelBoard,
} from '../world/pixelBoard';
import { VOXEL_PALETTE } from '../world/voxel';
import { Modal } from './Modal';

type Tool = 'brush' | 'fill' | 'eraser';
const TOOL_LABEL: Record<Tool, string> = { brush: '画笔', fill: '填充', eraser: '橡皮' };

/**
 * 16×16 像素画板：打开时读入墙上现在的画，改完立回体素地块远边的墙。
 * 颜色就是体素材质表，画上选什么，墙上就是什么方块。
 */
export const PixelBoardModal = () => {
  const town = useTown();
  const voxelCells = useTownStore((s) => s.voxelCells);
  const buildMaterial = useTownStore((s) => s.buildMaterial);
  const [board, setBoard] = useState<PixelBoard>(() => pixelBoardFromVoxels(useTownStore.getState().voxelCells));
  const [material, setMaterial] = useState(() => (buildMaterial > 0 ? buildMaterial : 12));
  const [tool, setTool] = useState<Tool>('brush');
  const isPainting = useRef(false);
  const changes = useMemo(() => pixelBoardChanges(board, voxelCells).length, [board, voxelCells]);

  useEffect(() => {
    const stop = () => { isPainting.current = false; };
    window.addEventListener('pointerup', stop);
    return () => window.removeEventListener('pointerup', stop);
  }, []);

  const apply = (col: number, row: number) => {
    const ink = tool === 'eraser' ? 0 : material;
    setBoard((prev) => (tool === 'fill' ? floodFillPixel(prev, col, row, ink) : paintPixel(prev, col, row, ink)));
  };
  const publish = () => {
    const problem = town.builder.publishPixelBoard(town.self, board);
    showToast(problem ?? '像素画立好了，去草坪墙边看看');
  };

  return (
    <Modal title="像素画板">
      <p className="hint">16×16，立到广场东南草坪远边的墙上，从广场看不镜像。打开时已读入墙上现在的画。</p>
      <div
        className="pixel-grid"
        role="grid"
        aria-label="16×16 画布"
        onPointerLeave={() => { isPainting.current = false; }}
      >
        {Array.from({ length: PIXEL_BOARD_SIZE * PIXEL_BOARD_SIZE }, (_, i) => {
          const col = i % PIXEL_BOARD_SIZE;
          const row = Math.floor(i / PIXEL_BOARD_SIZE);
          const cell = board[i]!;
          return (
            <button
              key={i}
              type="button"
              role="gridcell"
              className={cell ? 'pixel-cell' : 'pixel-cell empty'}
              aria-label={`第 ${row + 1} 行第 ${col + 1} 列${cell ? `，${VOXEL_PALETTE[cell]!.name}` : '，空'}`}
              style={cell ? { background: VOXEL_PALETTE[cell]!.color } : undefined}
              onPointerDown={(e) => { e.preventDefault(); isPainting.current = true; apply(col, row); }}
              onPointerEnter={() => { if (isPainting.current && tool !== 'fill') apply(col, row); }}
            />
          );
        })}
      </div>
      <div className="row wrap" aria-label="工具">
        {(Object.keys(TOOL_LABEL) as Tool[]).map((id) => (
          <button key={id} type="button" aria-pressed={tool === id} onClick={() => setTool(id)}>{TOOL_LABEL[id]}</button>
        ))}
        <button type="button" onClick={() => setBoard(pixelBoardFromVoxels(voxelCells))}>读入墙上的画</button>
        <button type="button" onClick={() => setBoard(emptyPixelBoard())}>清空</button>
      </div>
      <div className="row wrap" aria-label="材质">
        {VOXEL_PALETTE.slice(1).map((spec, i) => (
          <button
            key={spec.name}
            type="button"
            className="swatch"
            aria-label={spec.name}
            title={spec.name}
            aria-pressed={tool !== 'eraser' && material === i + 1}
            style={{ background: spec.color }}
            onClick={() => { setMaterial(i + 1); if (tool === 'eraser') setTool('brush'); }}
          />
        ))}
      </div>
      <div className="row">
        <button type="button" className="primary" disabled={!changes} onClick={publish}>
          立到草坪墙上{changes ? `（改 ${changes} 格）` : ''}
        </button>
        <span className="hint">{changes ? '只发送改动的格子' : '和墙上现在一样'}</span>
      </div>
    </Modal>
  );
};
