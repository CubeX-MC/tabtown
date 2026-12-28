import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { EMPTY_PLOT } from '../app/mason';
import { useTown } from '../app/context';
import { showToast, useTownStore } from '../state/useTownStore';
import {
  emptyPixelBoard, floodFillPixel, paintPixel, pixelBoardChanges, pixelBoardFromVoxels,
  PIXEL_BOARD_SIZE, type PixelBoard,
} from '../world/pixelBoard';
import { VOXEL_PALETTE } from '../world/voxel';
import { Modal } from './Modal';

const cellsHere = (s: ReturnType<typeof useTownStore.getState>) => (s.plots[s.chunk] ?? EMPTY_PLOT).cells;

type Tool = 'brush' | 'fill' | 'eraser';
const CURSOR_KEYS: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const TOOL_LABEL: Record<Tool, string> = { brush: '画笔', fill: '填充', eraser: '橡皮' };

/**
 * 16×16 像素画板：打开时读入墙上现在的画，改完立回体素地块远边的墙。
 * 颜色就是体素材质表，画上选什么，墙上就是什么方块。
 */
export const PixelBoardModal = () => {
  const town = useTown();
  const voxelCells = useTownStore(cellsHere);
  const buildMaterial = useTownStore((s) => s.buildMaterial);
  const [board, setBoard] = useState<PixelBoard>(() => pixelBoardFromVoxels(cellsHere(useTownStore.getState())));
  const [material, setMaterial] = useState(() => (buildMaterial > 0 ? buildMaterial : 12));
  const [tool, setTool] = useState<Tool>('brush');
  const [cursor, setCursor] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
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
  const moveCursor = (e: KeyboardEvent) => {
    const step = CURSOR_KEYS[e.key];
    if (!step) return;
    e.preventDefault();
    const clamp = (v: number) => Math.min(PIXEL_BOARD_SIZE - 1, Math.max(0, v));
    const next = clamp(Math.floor(cursor / PIXEL_BOARD_SIZE) + step[1]) * PIXEL_BOARD_SIZE + clamp((cursor % PIXEL_BOARD_SIZE) + step[0]);
    (grid.current?.children[next] as HTMLElement | undefined)?.focus();
  };
  const publish = () => {
    const problem = town.mason.publishPixelBoard(board);
    showToast(problem ?? '像素画立好了，去方块地块的远边看看');
  };

  return (
    <Modal title="像素画板">
      <p className="hint">16×16，立到这片街区的方块地块上，占南边的一面墙，从北边看是正的。打开时已读入墙上现在的画。方向键移动，空格或回车上色。</p>
      <div
        ref={grid}
        onKeyDown={moveCursor}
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
              tabIndex={i === cursor ? 0 : -1}
              onPointerDown={(e) => {
                e.preventDefault();
                // 触屏会把指针锁在按下的格子上，放开后拖动才能连续上色
                if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
                isPainting.current = true;
                apply(col, row);
              }}
              onClick={(e) => { if (e.detail === 0) apply(col, row); }}
              onFocus={() => setCursor(i)}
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
          立到地块墙上{changes ? `（改 ${changes} 格）` : ''}
        </button>
        <span className="hint">{changes ? '只发送改动的格子' : '和墙上现在一样'}</span>
      </div>
    </Modal>
  );
};
