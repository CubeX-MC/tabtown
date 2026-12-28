import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { actors } from '../state/actors';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { ChunkKey } from '../types/protocol';
import { air } from './atmosphere';
import { pickPlot, rayInPlot } from './plotPick';
import { pointer } from './pointer';
import { groundHit, heightAt } from './relief';

const KEYS: Record<string, readonly [number, number]> = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
};
const DRAG_THRESHOLD_PX = 6;
/** 按住方块不动多久后开始连续搭建，以及之后的间隔 */
const HOLD_DELAY_MS = 420;
const HOLD_REPEAT_MS = 160;
const PITCH_MIN = 0.12;
const PITCH_MAX = 1.35;
const DIST_MIN = 4;
const DIST_MAX = 32;
const ACTOR_HEIGHT = 1.9;
const ACTOR_PICK_RADIUS = 0.5;

const isTypingTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

export const PlayerController = () => {
  const town = useTown();
  const camera = useThree((s) => s.camera);
  const canvas = useThree((s) => s.gl.domElement);
  const rig = useRef({ yaw: 0, pitch: 0.34, dist: 11 });
  const pressed = useRef(new Set<string>());
  const focus = useMemo(() => new THREE.Vector3(town.self.pos.x, 1.4, town.self.pos.z), [town]);
  const marker = useRef<THREE.Mesh>(null);
  const markerUntil = useRef(0);

  useEffect(() => {
    const keys = pressed.current;
    const onDown = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || e.ctrlKey || e.metaKey || !(e.code in KEYS)) return;
      e.preventDefault();
      keys.add(e.code);
    };
    const onUp = (e: KeyboardEvent) => keys.delete(e.code);
    const clear = () => keys.clear();
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', clear);
    window.addEventListener('focusin', clear);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', clear);
      window.removeEventListener('focusin', clear);
    };
  }, []);

  useEffect(() => {
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const hit = new THREE.Vector3();
    const picks = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
    const active = new Map<number, { x: number; y: number }>();
    let dragged = 0;
    let pinch = 0;
    /** 正在搭方块的那根手指；此时拖动不转视角 */
    let mason: number | null = null;
    let masonChunk: ChunkKey | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;

    const groundAt = (e: PointerEvent): THREE.Vector3 | null => {
      const rect = canvas.getBoundingClientRect();
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2);
      raycaster.setFromCamera(ndc, camera);
      return groundHit(raycaster.ray.origin, raycaster.ray.direction, hit);
    };
    /** 点中的角色：视线与身体中轴的最近距离；近者优先 */
    const actorAt = (): string | null => {
      const [foot, head, onRay, onBody] = picks;
      let best: { id: string; depth: number } | null = null;
      for (const actor of actors.values()) {
        if (actor.id === town.self.id || actor.kind === 'sprite' || town.isHidden(actor.ownerPeerId)) continue;
        const ground = heightAt(actor.pos.x, actor.pos.z) + actor.pos.y;
        foot.set(actor.pos.x, ground + 0.2, actor.pos.z);
        head.set(actor.pos.x, ground + ACTOR_HEIGHT, actor.pos.z);
        const gap = raycaster.ray.distanceSqToSegment(foot, head, onRay, onBody);
        const depth = onRay.distanceTo(raycaster.ray.origin);
        if (gap < ACTOR_PICK_RADIUS ** 2 && (!best || depth < best.depth)) best = { id: actor.id, depth };
      }
      return best?.id ?? null;
    };
    const isMasonry = () => {
      const { isBuilding, buildPrefab } = useTownStore.getState();
      return isBuilding && buildPrefab === 'voxel';
    };
    const stopMasonry = () => {
      clearTimeout(holdTimer);
      mason = null;
      town.mason.end();
    };
    const repeatHold = () => {
      town.mason.hold();
      holdTimer = setTimeout(repeatHold, HOLD_REPEAT_MS);
    };
    /** 按在地块上就开始搭；按在别处仍是转视角 */
    const startMasonry = (e: PointerEvent) => {
      groundAt(e);
      pointer.plot = pickPlot(raycaster.ray);
      if (!pointer.plot) return;
      mason = e.pointerId;
      masonChunk = pointer.plot.chunk;
      town.mason.begin(pointer.plot.chunk, pointer.plot.hit);
      holdTimer = setTimeout(repeatHold, HOLD_DELAY_MS);
    };
    const pinchDistance = () => {
      const [a, b] = [...active.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };
    const zoom = (factor: number) => {
      rig.current.dist = THREE.MathUtils.clamp(rig.current.dist * factor, DIST_MIN, DIST_MAX);
    };

    const onDown = (e: PointerEvent) => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      canvas.setPointerCapture(e.pointerId);
      active.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (active.size === 1) dragged = 0;
      pinch = pinchDistance();
      if (active.size > 1) stopMasonry();
      else if (e.button === 0 && isMasonry()) startMasonry(e);
    };
    const onMove = (e: PointerEvent) => {
      const ground = groundAt(e);
      if (ground) Object.assign(pointer, { x: ground.x, z: ground.z, isValid: true });
      pointer.plot = isMasonry() ? pickPlot(raycaster.ray) : null;
      const prev = active.get(e.pointerId);
      if (!prev) return;
      const [dx, dy] = [e.clientX - prev.x, e.clientY - prev.y];
      active.set(e.pointerId, { x: e.clientX, y: e.clientY });
      dragged += Math.hypot(dx, dy);
      if (active.size > 1) {
        const next = pinchDistance();
        if (pinch && next) zoom(pinch / next);
        pinch = next;
      } else if (mason === e.pointerId) {
        if (dragged <= DRAG_THRESHOLD_PX || !masonChunk) return;
        clearTimeout(holdTimer);
        town.mason.drag(...rayInPlot(masonChunk, raycaster.ray));
      } else if (dragged > DRAG_THRESHOLD_PX) {
        rig.current.yaw -= dx * 0.006;
        rig.current.pitch = THREE.MathUtils.clamp(rig.current.pitch + dy * 0.004, PITCH_MIN, PITCH_MAX);
      }
    };
    const onUp = (e: PointerEvent) => {
      const wasSingle = active.size === 1;
      const wasMasonry = mason === e.pointerId;
      if (wasMasonry) stopMasonry();
      if (!active.delete(e.pointerId) || !wasSingle || dragged > DRAG_THRESHOLD_PX || e.type === 'pointercancel') return;
      if (wasMasonry || e.button !== 0) return;
      const ground = groundAt(e);
      const picked = useTownStore.getState().isBuilding ? null : actorAt();
      if (picked) return patchTown({ inspectedId: picked });
      if (!ground) return;
      patchTown({ inspectedId: null });
      Object.assign(pointer, { x: ground.x, z: ground.z, isValid: true });
      if (isMasonry()) return showToast('方块只能搭在木框围出的地块里');
      if (useTownStore.getState().isBuilding) {
        town.buildAt(ground.x, ground.z, rig.current.yaw);
        return;
      }
      town.moveTo({ x: ground.x, z: ground.z });
      marker.current?.position.set(ground.x, ground.y + 0.12, ground.z);
      markerUntil.current = performance.now() + 500;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(Math.exp(e.deltaY * 0.001));
    };
    const onContext = (e: Event) => e.preventDefault();

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContext);
    return () => {
      stopMasonry();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContext);
    };
  }, [camera, canvas, town]);

  useFrame((_, dt) => {
    const { yaw, pitch, dist } = rig.current;
    const keys = [...pressed.current].map((code) => KEYS[code]!);
    const right = keys.reduce((sum, [x]) => sum + x, 0) + town.joystick.x;
    const forward = keys.reduce((sum, [, z]) => sum + z, 0) + town.joystick.y;
    town.input.x = right * Math.cos(yaw) - forward * Math.sin(yaw);
    town.input.z = -right * Math.sin(yaw) - forward * Math.cos(yaw);
    town.tick(dt);

    const { pos } = town.self;
    const isFar = Math.hypot(pos.x - focus.x, pos.z - focus.z) > 20; // 传送后镜头直接跟上
    const follow = isFar ? 1 : 1 - Math.exp(-dt * 9);
    focus.x += (pos.x - focus.x) * follow;
    focus.z += (pos.z - focus.z) * follow;
    focus.y += (1.4 + pos.y + heightAt(pos.x, pos.z) - focus.y) * follow;
    camera.position.set(
      focus.x + Math.sin(yaw) * Math.cos(pitch) * dist,
      focus.y + Math.sin(pitch) * dist,
      focus.z + Math.cos(yaw) * Math.cos(pitch) * dist,
    );
    camera.lookAt(focus);
    air.focus.value.set(focus.x, focus.y, focus.z, 1);
    if (marker.current) marker.current.visible = performance.now() < markerUntil.current;
  });

  return (
    <mesh ref={marker} rotation-x={-Math.PI / 2} visible={false}>
      <ringGeometry args={[0.3, 0.42, 20]} />
      <meshBasicMaterial color="#fffaf0" transparent opacity={0.85} toneMapped={false} />
    </mesh>
  );
};
