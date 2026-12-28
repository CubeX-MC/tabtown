import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { holderOf } from '../net/claims';
import { actors, type ActorRuntime } from '../state/actors';
import { ARC_LIFETIME_MS, thoughtArcs } from '../state/arcs';
import { stageOf } from '../state/decay';
import { useTownStore } from '../state/useTownStore';

/**
 * 四层宏观社会态势图（MeshOverlay v2.0）：
 *   Layer 1 (network): WebRTC 直连青色线 + 思维流光 + 算力支援玫红脉冲 + 灯塔光环
 *   Layer 2 (economy): SignedClaim 签发/背书流转的金色有向弧线（线宽对应流通频次）
 *   Layer 3 (trust):   派系互信色环（绿=信任/守约，青=普通，红=失信/反对）+ 违约举证红线
 *   Layer 4 (entropy): 建筑存在熵增冷暖光晕（青绿=鲜活，琥珀=风化，冷蓝=虚影）
 * 单个动态缓冲 + 单个基础材质，卸载时完整 dispose 释放显存。
 */
const MAX_PRIMS = 128;
const SEGMENTS = 22;
const HEAD_Y = 1.7;
const VERTICES = MAX_PRIMS * SEGMENTS * 6;
const HALF_WIDTH = 0.045;
const HALO_Y = 0.14;
const HALO_MIN_SCORE = 1;

const LINK_COLOR = new THREE.Color('#12a99c');
const SUPPORT_COLOR = new THREE.Color('#e8467c');
const THOUGHT_COLOR = new THREE.Color('#f59a00');
const HALO_COLOR = new THREE.Color('#ffc93c');
const CLAIM_GOLD = new THREE.Color('#ffb300');
const TRUST_GOOD = new THREE.Color('#3ea87b');
const TRUST_NEUTRAL = new THREE.Color('#4f8a8b');
const TRUST_BAD = new THREE.Color('#d9483b');
const ENTROPY_FRESH = new THREE.Color('#35c2a1');
const ENTROPY_WEATHERED = new THREE.Color('#e69f22');
const ENTROPY_PHANTOM = new THREE.Color('#5ca8f0');
const WITNESS_CYAN = new THREE.Color('#64d9e8');

const actorForPeer = (peerId: string): ActorRuntime | undefined =>
  actors.get(`${peerId.slice(0, 24)}:self`) ?? [...actors.values()].find((a) => a.ownerPeerId === peerId && a.kind !== 'sprite');

export const MeshOverlay = () => {
  const town = useTown();
  const { geometry, positions, colors, material } = useMemo(() => {
    const buffer = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array(VERTICES * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const color = new THREE.BufferAttribute(new Float32Array(VERTICES * 4), 4).setUsage(THREE.DynamicDrawUsage);
    buffer.setAttribute('position', position).setAttribute('color', color);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
    });
    return { geometry: buffer, positions: position, colors: color, material: mat };
  }, []);

  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);

  const scratch = useMemo(() => ({ p: new THREE.Vector3(), q: new THREE.Vector3(), side: new THREE.Vector3(), eye: new THREE.Vector3() }), []);

  useFrame(({ clock, camera }) => {
    const { p, q, side, eye } = scratch;
    const t = clock.elapsedTime;
    let vertex = 0;
    let count = 0;

    const drawArc = (a: { x: number; z: number }, b: { x: number; z: number }, tint: THREE.Color, strength: number, speed: number, lift: number, widthScale = 1, dashed = false) => {
      if (count >= MAX_PRIMS) return;
      count += 1;
      const height = lift + Math.hypot(a.x - b.x, a.z - b.z) * 0.22;
      const at = (out: THREE.Vector3, k: number) =>
        out.set(a.x + (b.x - a.x) * k, HEAD_Y + 4 * height * k * (1 - k), a.z + (b.z - a.z) * k);
      const emit = (origin: THREE.Vector3, sign: number, alpha: number) => {
        positions.setXYZ(vertex, origin.x + side.x * sign, origin.y + side.y * sign, origin.z + side.z * sign);
        colors.setXYZW(vertex, tint.r, tint.g, tint.b, alpha);
        vertex += 1;
      };
      const alphaAt = (k: number) => {
        if (dashed && Math.floor(k * 12) % 2 === 1) return 0.08 * strength;
        return strength * (0.35 + 0.65 * Math.max(0, Math.sin((k * 2 - t * speed) * Math.PI)));
      };
      for (let i = 0; i < SEGMENTS; i += 1) {
        const [k0, k1] = [i / SEGMENTS, (i + 1) / SEGMENTS];
        at(p, k0);
        at(q, k1);
        eye.subVectors(camera.position, p);
        const width = HALF_WIDTH * widthScale * Math.max(1, eye.length() / 14);
        side.subVectors(q, p).cross(eye).normalize().multiplyScalar(width);
        const [a0, a1] = [alphaAt(k0), alphaAt(k1)];
        emit(p, 1, a0); emit(p, -1, a0); emit(q, 1, a1);
        emit(q, 1, a1); emit(p, -1, a0); emit(q, -1, a1);
      }
    };

    const drawRing = (pos: { x: number; z: number }, inner: number, outer: number, tint: THREE.Color, alpha: number) => {
      if (count >= MAX_PRIMS) return;
      count += 1;
      const put = (angle: number, radius: number) => {
        positions.setXYZ(vertex, pos.x + Math.cos(angle) * radius, HALO_Y, pos.z + Math.sin(angle) * radius);
        colors.setXYZW(vertex, tint.r, tint.g, tint.b, alpha);
        vertex += 1;
      };
      for (let i = 0; i < SEGMENTS; i += 1) {
        const [a0, a1] = [(i / SEGMENTS) * Math.PI * 2, ((i + 1) / SEGMENTS) * Math.PI * 2];
        put(a0, inner); put(a0, outer); put(a1, outer);
        put(a1, outer); put(a1, inner); put(a0, inner);
      }
    };

    const { peers, standing, meshLayers, exchange, credits, props, witnessLinks } = useTownStore.getState();

    // Layer 1: 算力与网络层
    if (meshLayers.network) {
      if (standing.score >= HALO_MIN_SCORE) {
        const outer = (standing.isLighthouse ? 1.15 : 0.73) + Math.sin(t * 2.4) * 0.04;
        drawRing(town.self.pos, standing.isLighthouse ? 0.85 : 0.6, outer, HALO_COLOR, standing.isLighthouse ? 0.95 : 0.65);
      }
      for (const peer of peers) {
        const actor = peer.score >= HALO_MIN_SCORE && !peer.isHidden ? actorForPeer(peer.peerId) : undefined;
        if (actor) {
          const outer = (peer.isLighthouse ? 1.15 : 0.73) + Math.sin(t * 2.4) * 0.04;
          drawRing(actor.pos, peer.isLighthouse ? 0.85 : 0.6, outer, HALO_COLOR, peer.isLighthouse ? 0.95 : 0.65);
        }
      }
      for (const actor of actors.values()) {
        if (actor.isLocal || !actor.id.endsWith(':self') || town.isHidden(actor.ownerPeerId)) continue;
        drawArc(town.self.pos, actor.pos, LINK_COLOR, 0.95, 0.6, 1);
      }
      const now = Date.now();
      for (const arc of thoughtArcs.list) {
        const [from, to] = [actors.get(arc.from), actors.get(arc.to)];
        const life = 1 - (now - arc.at) / ARC_LIFETIME_MS;
        if (arc.kind !== 'native' && from && to && life > 0) drawArc(from.pos, to.pos, arc.kind === 'support' ? SUPPORT_COLOR : THOUGHT_COLOR, life, arc.kind === 'support' ? 2.4 : 1.6, 1.8);
      }
    }

    // Layer 2: 承诺函经济层（金色有向流转弧线）
    if (meshLayers.economy) {
      const flowCount = new Map<string, { from: string; to: string; n: number }>();
      const addFlow = (from: string, to: string) => {
        if (from === to) return;
        const key = `${from}|${to}`;
        const prev = flowCount.get(key);
        if (prev) prev.n += 1;
        else flowCount.set(key, { from, to, n: 1 });
      };
      for (const h of exchange.holdings) addFlow(h.claim.terms.issuerPeerId, holderOf(h.claim));
      for (const i of exchange.issued) addFlow(i.claim.terms.issuerPeerId, holderOf(i.claim));
      for (const g of exchange.given) addFlow(g.terms.issuerPeerId, holderOf(g));
      for (const { from, to, n } of flowCount.values()) {
        const [a, b] = [actorForPeer(from), actorForPeer(to)];
        if (a && b) drawArc(a.pos, b.pos, CLAIM_GOLD, 0.95, 1.4, 2.2, Math.min(2.6, 1 + n * 0.35));
      }
    }

    // Layer 3: 信用与派系层（派系色环 + 违约举证红线）
    if (meshLayers.trust) {
      for (const actor of actors.values()) {
        if (actor.kind === 'sprite' || town.isHidden(actor.ownerPeerId)) continue;
        const tag = credits[actor.ownerPeerId];
        const peer = peers.find((x) => x.peerId === actor.ownerPeerId);
        const color = tag === 'defaulted' || peer?.isListed || peer?.isFlagged
          ? TRUST_BAD
          : tag === 'reliable' || peer?.isTrusted
            ? TRUST_GOOD
            : TRUST_NEUTRAL;
        drawRing(actor.pos, 0.72, 0.92, color, 0.85);
      }
      for (const dispute of exchange.disputes) {
        const [a, b] = [actorForPeer(dispute.complainantPeerId), actorForPeer(dispute.accusedPeerId)];
        if (a && b) drawArc(a.pos, b.pos, TRUST_BAD, 0.9, 0.8, 1.2, 1.35, true);
      }
    }

    // Layer 4: 存在熵增与代谢层（建筑衰减光晕 + 外部见证人 → 被托举目标的淡青见证连线）
    if (meshLayers.entropy) {
      for (const prop of props.slice(0, 48)) {
        const stage = stageOf(prop);
        if (stage === 'forgotten') continue;
        const color = stage === 'fresh' ? ENTROPY_FRESH : stage === 'weathered' ? ENTROPY_WEATHERED : ENTROPY_PHANTOM;
        drawRing(prop.pos, 0.95, 1.45, color, stage === 'phantom' ? 0.85 : 0.55);
      }
      for (const w of witnessLinks) {
        const from = actorForPeer(w.witnessPeerId);
        const to = w.targetPos ?? actorForPeer(w.targetPeerId)?.pos;
        if (from && to) drawArc(from.pos, to, WITNESS_CYAN, 0.72, 1.1, 1.6, 0.75);
      }
    }

    geometry.setDrawRange(0, vertex);
    positions.needsUpdate = true;
    colors.needsUpdate = true;
  });

  return <mesh geometry={geometry} material={material} frustumCulled={false} renderOrder={3} />;
};
