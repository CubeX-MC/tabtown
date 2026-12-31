import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { restLabel } from '../agent/rest';
import { actors, type ActorRuntime } from '../state/actors';
import { clarityAt, clarityStep, garble } from '../state/hearing';
import { useTownStore } from '../state/useTownStore';
import type { ActorKind } from '../types/protocol';
import { animateActor, createGait, spinOf, type Limbs } from './actorPose';
import { acquireAvatar, CAPE_AT, ELBOW_DROP, FRAME_SCALE, HIP_Y, KNEE_DROP, releaseAvatar, SHOULDER_X, SHOULDER_Y } from './avatar';
import { floorAt } from './blockWalls';
import { actorMaterial, clothMaterial } from './geometry';
import { animateMbtiRig, buildMbtiRig, loadMbtiTemplates, mbtiForSeed, type MbtiRig } from './mbtiAvatars';
import { MicroGeometryMesh } from './MicroGeometryMesh';
import { heightAt } from './relief';
import { SpriteMesh } from './SpriteMesh';
import { activityLabelFor, ACTIVITY_LIFT_M, BUBBLE_LIFT_M, BUBBLE_Y, SPEAK_NEAR_M } from './bubblePick';
import { BUBBLE_STYLE, createTextSprite, NAME_STYLE } from './textSprite';
import { t } from '../i18n';

const KIND_BADGE: Record<ActorKind, string> = { human: '#c8553d', agent: '#4f8a8b', hybrid_afk: '#d9a441', sprite: '#8f8577' };
export const KIND_LABEL: Record<ActorKind, string> = { human: t('真人'), agent: t('主权公民'), hybrid_afk: t('模型代玩'), sprite: t('小精灵') };

const LEG_X = 0.088;
const NAME_Y = 2.08;
const LABEL_CULL_DIST_M = 24;
const DETAIL_CULL_DIST_M = 45;

// Module-level shared geometries & materials reused across ALL actors (zero join-time GPU buffer churn!)
const SHARED_SHADOW_GEO = new THREE.PlaneGeometry(1.18, 1.18);
const SHARED_SHADOW_MAT = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, opacity: 0.88 });
const SHARED_VEIL_GEO = new THREE.SphereGeometry(0.85, 16, 12);
const SHARED_VEIL_MAT = new THREE.MeshBasicMaterial({ color: '#aeb4c6', transparent: true, opacity: 0.34, depthWrite: false, toneMapped: false });
const SHARED_CROWN_GEO = new THREE.TorusGeometry(0.42, 0.045, 6, 24);
const SHARED_CROWN_MAT = new THREE.MeshBasicMaterial({ color: '#ffcf4a', toneMapped: false });
const SHARED_SOS_GEO = new THREE.RingGeometry(0.28, 0.4, 24);
const SHARED_SOS_MAT = new THREE.MeshBasicMaterial({ color: '#ff6a4a', transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false });
const SHARED_SELF_RING_GEO = new THREE.RingGeometry(0.56, 0.625, 48);
const SHARED_BLINK_GEO = new THREE.BoxGeometry(0.042, 0.038, 0.008);
const SHARED_BLINK_MAT = new THREE.MeshBasicMaterial({ color: '#e8b893' });
let shadowMatTexSet = false;
const ensureShadowTex = (): THREE.CanvasTexture | null => {
  const tex = contactShadowTexture();
  if (tex && !shadowMatTexSet) {
    SHARED_SHADOW_MAT.map = tex;
    SHARED_SHADOW_MAT.needsUpdate = true;
    shadowMatTexSet = true;
  }
  return tex;
};

let cachedContactTex: THREE.CanvasTexture | null = null;
const contactShadowTexture = (): THREE.CanvasTexture | null => {
  if (typeof document === 'undefined') return null;
  if (cachedContactTex) return cachedContactTex;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(59, 45, 35, 0.42)');
  grad.addColorStop(0.55, 'rgba(59, 45, 35, 0.16)');
  grad.addColorStop(1, 'rgba(59, 45, 35, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  cachedContactTex = new THREE.CanvasTexture(canvas);
  return cachedContactTex;
};
/** 关掉图灵迷雾后，由模型操作的人在名字后面标明是哪一种 */
const nameOf = (actor: ActorRuntime, isSelf: boolean, isTuring: boolean): string => {
  if (isSelf) return '';
  if (isTuring || actor.kind === 'human') return actor.name;
  if (actor.id.startsWith('native:')) return `${actor.name} · WORLD-NATIVE`;
  return `${actor.name} · ${actor.restingSince ? t('休息中') : KIND_LABEL[actor.kind]}`;
};
/** 头顶显示什么：正在说的话，其次一个符号，再次休息标记 */
const overheadOf = (actor: ActorRuntime, step: number, now: number): string => {
  if (step <= 0) return '';
  if (actor.bubble && now < actor.bubbleUntil) return garble(actor.bubble, step);
  if (actor.emote && now < actor.emoteUntil) return actor.emote;
  return actor.restingSince ? restLabel(actor.restingSince, now) : '';
};

// ---------- Central actor frame loop ----------
// 所有角色共用一次 useFrame：每帧只读一次 store，并把气泡抬升、搬运索引等共享计算做一遍。
// 角色实例仅注册一个更新函数；静态/离屏时不再各自订阅 R3F 帧循环。
interface ActorFrameShared {
  state: ReturnType<typeof useTownStore.getState>;
  nowMs: number;
  haulStrainByPeer: Map<string, number>;
  speakingLifts: Map<string, number>;
  haulAnim: { isHauling: boolean; strain01: number };
}
type ActorFrameUpdate = (clock: { elapsedTime: number }, dt: number, shared: ActorFrameShared) => void;
const actorUpdaters = new Map<string, ActorFrameUpdate>();

/** 统计每个说话者附近（2.8m 内、id 更小）的说话者数量，O(S) 空间哈希代替逐角色全表扫描。 */
const collectSpeakingLifts = (nowMs: number, out: Map<string, number>): void => {
  out.clear();
  const speaking: ActorRuntime[] = [];
  for (const actor of actors.values()) {
    if (actor.bubble && nowMs < actor.bubbleUntil && actor.kind !== 'sprite') speaking.push(actor);
  }
  if (speaking.length < 2) return;
  const cells = new Map<string, ActorRuntime[]>();
  const cell = (v: number) => Math.floor(v / SPEAK_NEAR_M);
  for (const actor of speaking) {
    const key = `${cell(actor.pos.x)}:${cell(actor.pos.z)}`;
    let list = cells.get(key);
    if (!list) { list = []; cells.set(key, list); }
    list.push(actor);
  }
  for (const actor of speaking) {
    const cx = cell(actor.pos.x);
    const cz = cell(actor.pos.z);
    let count = 0;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const list = cells.get(`${cx + dx}:${cz + dz}`);
        if (!list) continue;
        for (const other of list) {
          if (other.id >= actor.id) continue;
          if (Math.hypot(other.pos.x - actor.pos.x, other.pos.z - actor.pos.z) <= SPEAK_NEAR_M) count += 1;
        }
      }
    }
    if (count) out.set(actor.id, count * BUBBLE_LIFT_M);
  }
};

const ActorFrameDriver = memo(() => {
  const sharedRef = useRef<ActorFrameShared | null>(null);
  if (!sharedRef.current) {
    sharedRef.current = {
      state: useTownStore.getState(),
      nowMs: 0,
      haulStrainByPeer: new Map(),
      speakingLifts: new Map(),
      haulAnim: { isHauling: false, strain01: 0 },
    };
  }
  useFrame(({ clock }, dt) => {
    const shared = sharedRef.current!;
    const state = useTownStore.getState();
    const nowMs = Date.now();
    shared.state = state;
    shared.nowMs = nowMs;
    const strain = shared.haulStrainByPeer;
    strain.clear();
    for (const haul of state.activeHauls) {
      if (!strain.has(haul.leaderId)) strain.set(haul.leaderId, haul.strain01);
      for (const helper of haul.helperIds) if (!strain.has(helper)) strain.set(helper, haul.strain01);
    }
    collectSpeakingLifts(nowMs, shared.speakingLifts);
    for (const update of actorUpdaters.values()) update(clock, dt, shared);
  });
  return null;
});
ActorFrameDriver.displayName = 'ActorFrameDriver';

export const ActorMesh = memo(({ id }: { id: string }) => {
  const town = useTown();
  const root = useRef<THREE.Group>(null);
  const torso = useRef<THREE.Group>(null);
  const crown = useRef<THREE.Mesh>(null);
  const selfRing = useRef<THREE.Mesh>(null);
  const handArtifact = useRef<THREE.Group>(null);
  const [heldArtifactId, setHeldArtifactId] = useState<string | undefined>(() => actors.get(id)?.heldArtifactId);
  const heldMicroSpec = useTownStore((s) => {
    if (!heldArtifactId) return null;
    const hit = s.artifacts.find((a) => a.artifactId === heldArtifactId);
    return hit?.microGeo && hit.portable && hit.parentKind === 'actor_inventory' ? hit.microGeo : null;
  });
  const limbs = useRef<Limbs>({ armL: null, armR: null, legL: null, legR: null, shinL: null, shinR: null, foreL: null, foreR: null, cape: null });
  const gait = useRef(createGait());
  const veil = useRef<THREE.Mesh>(null);
  const sos = useRef<THREE.Mesh>(null);
  const seed = useTownStore((s) => s.avatarSeeds[id]) ?? actors.get(id)?.avatarSeed ?? 0;
  const mbtiType = mbtiForSeed(seed);
  const avatar = useMemo(() => acquireAvatar(seed), [seed]);
  const [mbtiRig, setMbtiRig] = useState<MbtiRig | null>(null);
  const labels = useMemo(() => ({
    name: createTextSprite(NAME_STYLE),
    bubble: createTextSprite(BUBBLE_STYLE),
    activity: createTextSprite({ ...NAME_STYLE, size: 17, color: '#fffceb', background: 'rgba(29,65,61,0.88)', padding: 6 }),
  }), []);
  const selfRingMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#ffe3a8', transparent: true, opacity: 0.72, depthWrite: false, toneMapped: false }), []);
  const phase = (seed % 100) / 10;
  const shadowRef = useRef<THREE.Mesh>(null);
  const blinkRef = useRef<THREE.Group>(null);
  const shadowTex = useMemo(ensureShadowTex, []);
  // 中心帧循环读取最新渲染状态；更新函数只注册一次（按 id 稳定）
  const latest = useRef({ mbtiRig, labels, selfRingMat, phase, heldArtifactId, heldMicroSpec });
  latest.current.mbtiRig = mbtiRig;
  latest.current.labels = labels;
  latest.current.selfRingMat = selfRingMat;
  latest.current.phase = phase;
  latest.current.heldArtifactId = heldArtifactId;
  latest.current.heldMicroSpec = heldMicroSpec;

  useEffect(() => {
    let active = true;
    let built: MbtiRig | null = null;
    loadMbtiTemplates()
      .then((templates) => {
        const tpl = templates.get(mbtiType);
        if (!active || !tpl) return;
        built = buildMbtiRig(tpl);
        setMbtiRig(built);
      })
      .catch(() => { /* 回退至程序化角色 */ });
    return () => {
      active = false;
      built?.dispose();
    };
  }, [mbtiType]);

  useEffect(() => () => releaseAvatar(seed), [seed]);
  useEffect(() => () => {
    labels.name.dispose();
    labels.bubble.dispose();
    labels.activity.dispose();
    selfRingMat.dispose();
  }, [labels, selfRingMat]);

  useEffect(() => {
    const update: ActorFrameUpdate = (clock, dt, shared) => {
      const actor = actors.get(id);
      const group = root.current;
      const torsoGroup = torso.current;
      if (!actor || !group || !torsoGroup) return;
      const cur = latest.current;
      if (actor.heldArtifactId !== cur.heldArtifactId) setHeldArtifactId(actor.heldArtifactId);
      const st = shared.state;
      const { isTuring, isMeshVisible, isFirstPerson, isLocked, viewMode, cameraMode, metabolicByPeer } = st;
      const isSelf = actor.id === town.self.id;
      const isSelfFp = cameraMode === '1p' || isFirstPerson;
      const isOverview = cameraMode === 'overview' || viewMode === 'observer';
      const strain01 = shared.haulStrainByPeer.get(actor.ownerPeerId);
      let haulAnim: { isHauling: boolean; strain01: number } | undefined;
      if (strain01 !== undefined) {
        shared.haulAnim.isHauling = true;
        shared.haulAnim.strain01 = strain01;
        haulAnim = shared.haulAnim;
      }
      // 俯瞰与第一人称均隐藏自身整个角色根组（含光环、皇冠、阴影、头饰），避免近裁剪穿模
      group.visible = !town.isHidden(actor.ownerPeerId) && !(isSelf && (isOverview || isSelfFp));
      if (!group.visible) return;
      // v2.1 代谢视觉反馈：观测模式下微弱公民轻度缩放提示边缘态，共鸣态呈现光环
      const tier = metabolicByPeer[actor.ownerPeerId]?.tier;
      const obsScale = isOverview && tier === 'faint' ? 0.9 : 1;
      torsoGroup.scale.setScalar(FRAME_SCALE * obsScale);
      // 休眠的原住民：低饱和的半透明光晕罩住静坐的身形
      if (veil.current) veil.current.visible = actor.id.startsWith('native:') && actor.anim === 'sit';
      group.position.set(actor.pos.x, actor.pos.y + heightAt(actor.pos.x, actor.pos.z), actor.pos.z);
      const t = clock.elapsedTime + cur.phase;
      group.rotation.y = actor.rotY + spinOf(actor, t);
      const rig = cur.mbtiRig;
      if (rig) {
        rig.root.scale.setScalar(obsScale);
        animateMbtiRig(rig, actor, t, dt, gait.current, haulAnim);
        if (actor.pose === 'crouch') rig.root.scale.y = obsScale * 0.78;
      } else {
        animateActor(actor, torsoGroup, limbs.current, gait.current, { t, dt, support: actor.pos.y > 0 ? floorAt(actor.pos.x, actor.pos.z, actor.pos.y) : 0, haul: haulAnim });
      }
      // Distance culling: skip text sprite updates beyond 24m and subtle micro-animations beyond 45m
      const dist = Math.hypot(actor.pos.x - town.self.pos.x, actor.pos.z - town.self.pos.z);
      const isShown = !isSelf || !isSelfFp;
      torsoGroup.visible = isShown && !rig;
      if (rig) rig.root.visible = isShown;
      const labels = cur.labels;
      if (isShown && dist <= LABEL_CULL_DIST_M) {
        const clarity = clarityAt(dist);
        const nowMs = shared.nowMs;
        const [name, overhead] = [nameOf(actor, isSelf, isTuring), overheadOf(actor, clarityStep(clarity), nowMs)];
        const status = activityLabelFor(st.agentCards[id]?.activity, nowMs);
        const spriteScale = viewMode === 'iso25d' ? 0.56 : 0.76;
        labels.name.setScale(spriteScale);
        labels.bubble.setScale(spriteScale);
        labels.name.set(name, isTuring ? undefined : KIND_BADGE[actor.kind]);
        labels.bubble.set(overhead);
        labels.bubble.setOpacity(clarity);
        labels.name.sprite.visible = name !== '';
        labels.bubble.sprite.visible = overhead !== '';
        labels.activity.sprite.visible = !!status;
        if (status) {
          labels.activity.set(status);
          labels.activity.setScale(spriteScale * 1.15);
        }
        const speaking = !!actor.bubble && nowMs < actor.bubbleUntil && actor.kind !== 'sprite';
        labels.bubble.sprite.position.y = BUBBLE_Y + (status ? ACTIVITY_LIFT_M : 0) + (speaking ? (shared.speakingLifts.get(actor.id) ?? 0) : 0);
      } else {
        labels.name.sprite.visible = false;
        labels.bubble.sprite.visible = false;
        labels.activity.sprite.visible = false;
      }
      if (sos.current) {
        const down = actor.vitalState === 'downed' || actor.hp === 0 || actor.pose === 'down';
        sos.current.visible = down;
        if (down && dist <= DETAIL_CULL_DIST_M) {
          sos.current.scale.setScalar(1 + Math.sin(clock.elapsedTime * 4) * 0.12);
        }
      }
      if (selfRing.current) {
        const isResonant = isOverview && tier === 'resonant';
        selfRing.current.visible = isShown && (isResonant || (isSelf && !isSelfFp && !isLocked && actor.pose !== 'lie' && actor.pose !== 'belly'));
        if (selfRing.current.visible) {
          selfRing.current.scale.setScalar(1 + Math.sin(clock.elapsedTime * 2.8) * 0.045);
          cur.selfRingMat.color.set(isResonant ? '#38d3b5' : '#ffe3a8');
          cur.selfRingMat.opacity = isResonant ? 0.85 : 0.72;
        }
      }
      if (shadowRef.current) {
        const lift = Math.max(0, actor.pos.y);
        const s = Math.max(0.45, 1.0 - lift * 0.22);
        shadowRef.current.scale.setScalar(s);
        shadowRef.current.position.y = 0.03 - lift;
      }
      if (blinkRef.current) {
        const cycle = (clock.elapsedTime + cur.phase * 1.7) % 4.2;
        const isBlinking = !rig && dist <= DETAIL_CULL_DIST_M && cycle < 0.14;
        blinkRef.current.visible = isBlinking;
        if (isBlinking) {
          const lid = Math.sin((cycle / 0.14) * Math.PI);
          blinkRef.current.scale.set(1, Math.max(0.1, lid), 1);
        }
      }
      if (crown.current) {
        crown.current.visible = isShown && isMeshVisible && town.isArbiterActor(actor);
        if (crown.current.visible && dist <= DETAIL_CULL_DIST_M) {
          crown.current.rotation.z = clock.elapsedTime;
        }
      }
      if (handArtifact.current) {
        handArtifact.current.visible = isShown && !!cur.heldMicroSpec && !actor.isStaggered;
      }
    };
    actorUpdaters.set(id, update);
    return () => {
      if (actorUpdaters.get(id) === update) actorUpdaters.delete(id);
    };
  }, [id, town]);

  return (
    <group ref={root}>
      {mbtiRig && <primitive object={mbtiRig.root} />}
      <group ref={torso} scale={FRAME_SCALE}>
        <mesh geometry={avatar.body} material={actorMaterial} castShadow dispose={null} />
        <group ref={blinkRef} position={[0, 1.688, 0.193]} visible={false}>
          <mesh position={[-0.072, 0, 0]} geometry={SHARED_BLINK_GEO} material={SHARED_BLINK_MAT} dispose={null} />
          <mesh position={[0.072, 0, 0]} geometry={SHARED_BLINK_GEO} material={SHARED_BLINK_MAT} dispose={null} />
        </group>
        <mesh ref={(m) => void (limbs.current.cape = m)} geometry={avatar.cape} material={clothMaterial} position={[...CAPE_AT]} castShadow dispose={null} />
        {([['armL', 'foreL', -SHOULDER_X], ['armR', 'foreR', SHOULDER_X]] as const).map(([arm, fore, x]) => (
          <mesh key={arm} ref={(m) => void (limbs.current[arm] = m)} geometry={avatar.arm} material={actorMaterial} position={[x, SHOULDER_Y, 0]} castShadow dispose={null}>
            <mesh ref={(m) => void (limbs.current[fore] = m)} geometry={avatar[fore]} material={actorMaterial} position={[0, -ELBOW_DROP, 0]} dispose={null} />
          </mesh>
        ))}
        {([['legL', 'shinL', -LEG_X], ['legR', 'shinR', LEG_X]] as const).map(([leg, shin, x]) => (
          <mesh key={leg} ref={(m) => void (limbs.current[leg] = m)} geometry={avatar.thigh} material={actorMaterial} position={[x, HIP_Y, 0]} castShadow dispose={null}>
            <mesh ref={(m) => void (limbs.current[shin] = m)} geometry={avatar.shin} material={actorMaterial} position={[0, -KNEE_DROP, 0]} dispose={null} />
          </mesh>
        ))}
      </group>
      <group ref={handArtifact} position={[0.34, 0.84, 0.24]} visible={false}>
        {heldMicroSpec && <MicroGeometryMesh spec={heldMicroSpec} held />}
      </group>
      <mesh ref={veil} geometry={SHARED_VEIL_GEO} material={SHARED_VEIL_MAT} position={[0, 0.7, 0]} visible={false} renderOrder={3} dispose={null} />
      <mesh ref={crown} geometry={SHARED_CROWN_GEO} material={SHARED_CROWN_MAT} position={[0, 2.02, 0]} rotation-x={Math.PI / 2} visible={false} dispose={null} />
      {shadowTex && (
        <mesh ref={shadowRef} geometry={SHARED_SHADOW_GEO} material={SHARED_SHADOW_MAT} position={[0, 0.03, 0]} rotation-x={-Math.PI / 2} renderOrder={0} dispose={null} />
      )}
      <mesh ref={sos} geometry={SHARED_SOS_GEO} material={SHARED_SOS_MAT} position={[0, 1.15, 0]} rotation-x={-Math.PI / 2} visible={false} dispose={null} />
      <mesh ref={selfRing} geometry={SHARED_SELF_RING_GEO} material={selfRingMat} position={[0, 0.05, 0]} rotation-x={-Math.PI / 2} visible={false} dispose={null} />
      <primitive object={labels.activity.sprite} position={[0, BUBBLE_Y, 0]} />
      <primitive object={labels.name.sprite} position={[0, NAME_Y, 0]} />
      <primitive object={labels.bubble.sprite} position={[0, BUBBLE_Y, 0]} renderOrder={2} />
    </group>
  );
});
ActorMesh.displayName = 'ActorMesh';

export const ActorsLayer = () => {
  const ids = useTownStore((s) => s.actorIds);
  return (
    <>
      <ActorFrameDriver />
      {ids.map((id) => (actors.get(id)?.kind === 'sprite' ? <SpriteMesh key={id} id={id} /> : <ActorMesh key={id} id={id} />))}
    </>
  );
};