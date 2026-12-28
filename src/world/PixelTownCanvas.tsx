import { useEffect, useRef } from 'react';
import { useTown } from '../app/context';
import { interact } from '../app/interact';
import { patchTown, useTownStore } from '../state/useTownStore';
import { attachKeyboard } from './controls/keyboard';
import { GROUND_SQUASH, PX_PER_M } from './pixel2d/sprites';
import { unprojectFromScreen } from './pixel2d/projection';
import { renderPixelTownFrame, type PixelCamera, type PixelHitTarget } from './pixel2d/renderer';

const DEFAULT_ZOOM = 1.65;
const MIN_ZOOM = 1.05;
const MAX_ZOOM = 3.8;

/**
 * 斯坦福小镇 / 星露谷风格 2D 像素渲染器（Canvas2D）。
 * 与 3D 共享同一套世界状态、人物身份、语义物件、四层态势图与键盘操作，可随时无损切换。
 */
export const PixelTownCanvas = () => {
  const town = useTown();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const camRef = useRef<PixelCamera>({ x: town.self.pos.x, z: town.self.pos.z - 0.8, zoom: DEFAULT_ZOOM });
  const hitsRef = useRef<PixelHitTarget[]>([]);
  const markerRef = useRef<{ x: number; z: number; until: number } | null>(null);
  const hoveredBuildingRef = useRef<string | null>(null);
  const pinnedBuildingsRef = useRef<Set<string>>(new Set());
  const dragRef = useRef<{ active: boolean; moved: boolean; startX: number; startY: number; camX: number; camZ: number }>({
    active: false, moved: false, startX: 0, startY: 0, camX: 0, camZ: 0,
  });

  useEffect(() => {
    const keys = attachKeyboard(town);
    const canvas = canvasRef.current;
    if (!canvas) return keys.detach;
    const ctx = canvas.getContext('2d')!;
    let raf = 0;
    let last = performance.now();
    let elapsed = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      camRef.current.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camRef.current.zoom * factor));
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
      dragRef.current = {
        active: true, moved: false, startX: e.clientX, startY: e.clientY,
        camX: camRef.current.x, camZ: camRef.current.z,
      };
    };
    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const hoveredBld = [...hitsRef.current].reverse().find((h) => h.kind === 'building' && Math.hypot(h.sx - sx, h.sy - sy) <= h.r);
      hoveredBuildingRef.current = hoveredBld?.id ?? null;

      const d = dragRef.current;
      if (!d.active) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (Math.hypot(dx, dy) > 5) d.moved = true;
      if (d.moved && (useTownStore.getState().viewMode === 'observer' || e.buttons === 2 || e.buttons === 4)) {
        const scale = PX_PER_M * camRef.current.zoom;
        camRef.current.x = d.camX - dx / scale;
        camRef.current.z = d.camZ - dy / (scale * GROUND_SQUASH);
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d.active) return;
      d.active = false;
      if (d.moved) return;
      const rect = canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      // 优先点选语义物件与人物打开 Inspector；点建筑屋顶固定/收起掀顶透视
      const artOrActor = [...hitsRef.current].reverse().find((h) => (h.kind === 'artifact' || h.kind === 'actor') && Math.hypot(h.sx - sx, h.sy - sy) <= h.r);
      if (artOrActor?.kind === 'actor') {
        patchTown({ inspectedId: artOrActor.id, inspectedArtifactId: null });
        return;
      }
      if (artOrActor?.kind === 'artifact') {
        patchTown({ inspectedArtifactId: artOrActor.id, inspectedId: null });
        return;
      }
      const bld = [...hitsRef.current].reverse().find((h) => h.kind === 'building' && Math.hypot(h.sx - sx, h.sy - sy) <= h.r);
      if (bld) {
        const pinned = pinnedBuildingsRef.current;
        if (pinned.has(bld.id)) pinned.delete(bld.id);
        else pinned.add(bld.id);
        return;
      }
      pinnedBuildingsRef.current.clear();
      // 观测模式不移动化身；访客模式点击地面走过去（与渲染严格互逆）
      if (useTownStore.getState().viewMode === 'observer') return;
      const worldPt = unprojectFromScreen(sx, sy, camRef.current, rect.width, rect.height);
      town.moveTo({ x: worldPt.x, z: worldPt.z });
      markerRef.current = { x: worldPt.x, z: worldPt.z, until: Date.now() + 500 };
    };
    const onDblClick = () => {
      if (useTownStore.getState().nearby) interact(town);
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('dblclick', onDblClick);

    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      elapsed += dt;
      const { right = 0, forward = 0, isRunning = false } = keys.read();
      const mode = useTownStore.getState().viewMode;
      if (mode === 'observer') {
        const speed = (isRunning ? 26 : 13) * dt;
        camRef.current.x += right * speed;
        camRef.current.z -= forward * speed;
        town.input.x = 0;
        town.input.z = 0;
      } else {
        town.input.x = right;
        town.input.z = -forward;
        town.body.controls.isRunning = isRunning;
        town.body.controls.facing = null;
      }
      town.tick(dt);
      if (mode !== 'observer') {
        const ease = 1 - Math.exp(-dt * 7.5);
        camRef.current.x += (town.self.pos.x - camRef.current.x) * ease;
        camRef.current.z += (town.self.pos.z - 0.8 - camRef.current.z) * ease;
      }
      const res = renderPixelTownFrame(ctx, window.innerWidth, window.innerHeight, camRef.current, {
        self: town.self,
        seconds: town.clock.seconds(),
        weather: town.clock.weather(),
        time: elapsed,
        walkMarker: markerRef.current,
        hiddenFn: town.isHidden,
        hoveredBuildingId: hoveredBuildingRef.current,
        pinnedBuildingIds: pinnedBuildingsRef.current,
      });
      hitsRef.current = res.hits;
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('dblclick', onDblClick);
      keys.detach();
    };
  }, [town]);

  return <canvas ref={canvasRef} className="pixel-canvas" style={{ imageRendering: 'pixelated' }} onContextMenu={(e) => e.preventDefault()} />;
};
