import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { actors, type ActorRuntime } from '../state/actors';
import { ARC_LIFETIME_MS, thoughtArcs } from '../state/arcs';
import { useTownStore } from '../state/useTownStore';

/** Mesh 透视：青色为 WebRTC 直连，金色流光为智能体之间的思维交换，玫红脉冲为代理推理的算力支援，脚下光环为互助贡献者。单个动态缓冲，一次绘制。 */
const MAX_ARCS = 64;
const SEGMENTS = 22;
const HEAD_Y = 1.7;
const VERTICES = MAX_ARCS * SEGMENTS * 6;
const HALF_WIDTH = 0.045;
const LINK_COLOR = new THREE.Color('#12a99c');
const SUPPORT_COLOR = new THREE.Color('#e8467c');
const HALO_COLOR = new THREE.Color('#ffc93c');
const HALO_MIN_SCORE = 1;
const HALO_Y = 0.14;
const THOUGHT_COLOR = new THREE.Color('#f59a00');

export const MeshOverlay = () => {
  const town = useTown();
  const { geometry, positions, colors } = useMemo(() => {
    const buffer = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array(VERTICES * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const color = new THREE.BufferAttribute(new Float32Array(VERTICES * 4), 4).setUsage(THREE.DynamicDrawUsage);
    buffer.setAttribute('position', position).setAttribute('color', color);
    return { geometry: buffer, positions: position, colors: color };
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const scratch = useMemo(() => ({ p: new THREE.Vector3(), q: new THREE.Vector3(), side: new THREE.Vector3(), eye: new THREE.Vector3() }), []);

  useFrame(({ clock, camera }) => {
    const { p, q, side, eye } = scratch;
    const t = clock.elapsedTime;
    let vertex = 0;
    let count = 0;
    const draw = (a: ActorRuntime, b: ActorRuntime, tint: THREE.Color, strength: number, speed: number, lift: number) => {
      if (count >= MAX_ARCS) return;
      count += 1;
      const height = lift + Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) * 0.22;
      const at = (out: THREE.Vector3, k: number) =>
        out.set(a.pos.x + (b.pos.x - a.pos.x) * k, HEAD_Y + 4 * height * k * (1 - k), a.pos.z + (b.pos.z - a.pos.z) * k);
      const emit = (origin: THREE.Vector3, sign: number, alpha: number) => {
        positions.setXYZ(vertex, origin.x + side.x * sign, origin.y + side.y * sign, origin.z + side.z * sign);
        colors.setXYZW(vertex, tint.r, tint.g, tint.b, alpha);
        vertex += 1;
      };
      const alphaAt = (k: number) => strength * (0.35 + 0.65 * Math.max(0, Math.sin((k * 2 - t * speed) * Math.PI)));
      for (let i = 0; i < SEGMENTS; i += 1) {
        const [k0, k1] = [i / SEGMENTS, (i + 1) / SEGMENTS];
        at(p, k0);
        at(q, k1);
        // 让光带始终正对相机，宽度随距离略增以保持可见
        eye.subVectors(camera.position, p);
        const width = HALF_WIDTH * Math.max(1, eye.length() / 14);
        side.subVectors(q, p).cross(eye).normalize().multiplyScalar(width);
        const [a0, a1] = [alphaAt(k0), alphaAt(k1)];
        emit(p, 1, a0); emit(p, -1, a0); emit(q, 1, a1);
        emit(q, 1, a1); emit(p, -1, a0); emit(q, -1, a1);
      }
    };

    /** 贴地光环，与光带共用同一缓冲 */
    const drawHalo = (actor: ActorRuntime, isLighthouse: boolean) => {
      if (count >= MAX_ARCS) return;
      count += 1;
      const inner = isLighthouse ? 0.85 : 0.6;
      const outer = inner + (isLighthouse ? 0.3 : 0.13) + Math.sin(t * 2.4) * 0.04;
      const put = (angle: number, radius: number) => {
        positions.setXYZ(vertex, actor.pos.x + Math.cos(angle) * radius, HALO_Y, actor.pos.z + Math.sin(angle) * radius);
        colors.setXYZW(vertex, HALO_COLOR.r, HALO_COLOR.g, HALO_COLOR.b, isLighthouse ? 0.95 : 0.65);
        vertex += 1;
      };
      for (let i = 0; i < SEGMENTS; i += 1) {
        const [a0, a1] = [(i / SEGMENTS) * Math.PI * 2, ((i + 1) / SEGMENTS) * Math.PI * 2];
        put(a0, inner); put(a0, outer); put(a1, outer);
        put(a1, outer); put(a1, inner); put(a0, inner);
      }
    };

    const { peers, standing } = useTownStore.getState();
    if (standing.score >= HALO_MIN_SCORE) drawHalo(town.self, standing.isLighthouse);
    for (const peer of peers) {
      const actor = peer.score >= HALO_MIN_SCORE && !peer.isHidden ? actors.get(`${peer.peerId.slice(0, 24)}:self`) : undefined;
      if (actor) drawHalo(actor, peer.isLighthouse);
    }
    for (const actor of actors.values()) {
      if (actor.isLocal || !actor.id.endsWith(':self') || town.isHidden(actor.ownerPeerId)) continue;
      draw(town.self, actor, LINK_COLOR, 0.95, 0.6, 1);
    }
    const now = Date.now();
    for (const arc of thoughtArcs.list) {
      const [from, to] = [actors.get(arc.from), actors.get(arc.to)];
      const life = 1 - (now - arc.at) / ARC_LIFETIME_MS;
      if (from && to && life > 0) draw(from, to, arc.kind === 'support' ? SUPPORT_COLOR : THOUGHT_COLOR, life, arc.kind === 'support' ? 2.4 : 1.6, 1.8);
    }
    geometry.setDrawRange(0, vertex);
    positions.needsUpdate = true;
    colors.needsUpdate = true;
  });

  return (
    <mesh geometry={geometry} frustumCulled={false} renderOrder={3}>
      <meshBasicMaterial vertexColors transparent depthTest={false} depthWrite={false} side={THREE.DoubleSide} toneMapped={false} fog={false} />
    </mesh>
  );
};
