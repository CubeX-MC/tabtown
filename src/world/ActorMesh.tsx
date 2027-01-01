import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useTown } from '../app/context';
import { restLabel } from '../agent/rest';
import { actors, type ActorRuntime } from '../state/actors';
import { clarityAt, clarityStep, garble } from '../state/hearing';
import { useTownStore } from '../state/useTownStore';
import type { ActorKind } from '../types/protocol';
import { ActorLodMeshes, farBatch, getActorNear, setActorNear, subscribeActorNear } from './actorLod';
import { applyNearDiff, isSelfHiddenInView, resolveActorVisibility, selectActorLod, shouldForceSelfNear, shouldMountActorMesh, type LodCandidate } from './actorLodModel';
import { removeActorVisualEntry, setActorVisualEntry } from './actorVisualDebug';
import { animateActor, createGait, spinOf, type Limbs } from './actorPose';
import { acquireAvatar, CAPE_AT, ELBOW_DROP, FRAME_SCALE, HIP_Y, KNEE_DROP, releaseAvatar, SHOULDER_X, SHOULDER_Y } from './avatar';
import { floorAt } from './blockWalls';
import { activityLabelFor, ACTIVITY_LIFT_M, BUBBLE_LIFT_M, BUBBLE_Y, SPEAK_NEAR_M } from './bubblePick';
import { actorMaterial, clothMaterial } from './geometry';
import { LabelBatchMesh, labelBatch } from './labelBatch';
import { animateMbtiRig, buildMbtiRig, loadMbtiTemplates, mbtiForSeed, type MbtiRig } from './mbtiAvatars';
import { MicroGeometryMesh } from './MicroGeometryMesh';
import { PROFILES } from './quality';
import { heightAt } from './relief';
import { SpriteMesh } from './SpriteMesh';
import { lang, t } from '../i18n';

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
// 所有角色共用一次 useFrame：近景/远景 LOD 选择、标签候选、远景实例和角色更新都在这里完成。
interface ActorFrameShared {
  state: ReturnType<typeof useTownStore.getState>;
  nowMs: number;
  haulStrainByPeer: Map<string, number>;
  speakingLifts: Map<string, number>;
  haulAnim: { isHauling: boolean; strain01: number };
  cameraPos: THREE.Vector3;
  nearIds: Set<string>;
  prevNear: Set<string>;
}
type ActorFrameUpdate = (clock: { elapsedTime: number }, dt: number, shared: ActorFrameShared) => void;
const actorUpdaters = new Map<string, ActorFrameUpdate>();
const lodPicked: LodCandidate[] = [];
const lodRest: LodCandidate[] = [];
const lodCandidates: LodCandidate[] = [];
/** LOD 候选条目对象池：每帧从池中取用，避免为每个角色分配新对象 */
const lodPool: LodCandidate[] = [];
let lodPoolUsed = 0;
const lodEntry = (id: string, dist: number, isSelf: boolean): LodCandidate => {
  let entry = lodPool[lodPoolUsed];
  if (!entry) {
    entry = { id, dist, isSelf };
    lodPool[lodPoolUsed] = entry;
  } else {
    entry.id = id;
    entry.dist = dist;
    entry.isSelf = isSelf;
  }
  lodPoolUsed += 1;
  return entry;
};

// ---------- P3.4 每帧复用的临时结构（同步使用，不分配新数组/字符串） ----------
const speakingScratch: ActorRuntime[] = [];
const speakingCells = new Map<number, ActorRuntime[]>();
const speakingCellPool: ActorRuntime[][] = [];
const frameActors: ActorRuntime[] = [];
/** 数值格键：取代 `${cx}:${cz}` 字符串拼接（坐标量级远小于 32768 格） */
const cellKey = (cx: number, cz: number): number => (cx + 32768) * 65536 + (cz + 32768);
const cellIndex = (v: number): number => Math.floor(v / SPEAK_NEAR_M);

/** 统计每个说话者附近（2.8m 内、id 更小）的说话者数量，O(S) 空间哈希代替逐角色全表扫描。 */
const collectSpeakingLifts = (nowMs: number, out: Map<string, number>): void => {
  out.clear();
  speakingScratch.length = 0;
  for (const actor of actors.values()) {
    if (actor.bubble && nowMs < actor.bubbleUntil && actor.kind !== 'sprite') speakingScratch.push(actor);
  }
  if (speakingScratch.length < 2) return;
  for (const list of speakingCells.values()) {
    list.length = 0;
    speakingCellPool.push(list);
  }
  speakingCells.clear();
  for (const actor of speakingScratch) {
    const key = cellKey(cellIndex(actor.pos.x), cellIndex(actor.pos.z));
    let list = speakingCells.get(key);
    if (!list) {
      list = speakingCellPool.pop() ?? [];
      speakingCells.set(key, list);
    }
    list.push(actor);
  }
  for (const actor of speakingScratch) {
    const cx = cellIndex(actor.pos.x);
    const cz = cellIndex(actor.pos.z);
    let count = 0;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const list = speakingCells.get(cellKey(cx + dx, cz + dz));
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

/** 角色名牌文本缓存：字段未变化时复用字符串，避免每帧拼接 `${name} · ${kind}`。 */
interface NameCacheEntry { name: string; kind: ActorKind; turing: boolean; self: boolean; resting: boolean; lang: string; text: string; }
const nameCache = new Map<string, NameCacheEntry>();
const cachedNameOf = (actor: ActorRuntime, isSelf: boolean, isTuring: boolean): string => {
  const resting = !!actor.restingSince;
  let entry = nameCache.get(actor.id);
  if (!entry || entry.name !== actor.name || entry.kind !== actor.kind || entry.turing !== isTuring
    || entry.self !== isSelf || entry.resting !== resting || entry.lang !== lang) {
    entry = { name: actor.name, kind: actor.kind, turing: isTuring, self: isSelf, resting, lang, text: nameOf(actor, isSelf, isTuring) };
    nameCache.set(actor.id, entry);
  }
  return entry.text;
};
/** 标签批次键缓存：每个角色的 name/bubble/activity 键只生成一次。 */
interface LabelKeys { name: string; bubble: string; activity: string; }
const labelKeyCache = new Map<string, LabelKeys>();
const labelKeysOf = (id: string): LabelKeys => {
  let keys = labelKeyCache.get(id);
  if (!keys) {
    keys = { name: `name:${id}`, bubble: `bubble:${id}`, activity: `activity:${id}` };
    labelKeyCache.set(id, keys);
  }
  return keys;
};

const ActorFrameDriver = memo(() => {
  const town = useTown();
  const sharedRef = useRef<ActorFrameShared | null>(null);
  if (!sharedRef.current) {
    sharedRef.current = {
      state: useTownStore.getState(),
      nowMs: 0,
      haulStrainByPeer: new Map(),
      speakingLifts: new Map(),
      haulAnim: { isHauling: false, strain01: 0 },
      cameraPos: new THREE.Vector3(),
      nearIds: new Set(),
      prevNear: new Set(),
    };
  }
  useFrame(({ clock, camera }, dt) => {
    const shared = sharedRef.current!;
    const state = useTownStore.getState();
    const nowMs = Date.now();
    shared.state = state;
    shared.nowMs = nowMs;
    shared.cameraPos.copy(camera.position);
    const profile = PROFILES[state.quality.level];
    const perf = state.perf;
    const nearCap = Math.max(2, Math.round(profile.nearActors * (perf?.lodScale ?? 1)));
    const nearDist = profile.nearDist * (0.72 + 0.28 * (perf?.lodScale ?? 1));
    const farDist = profile.farDist * (0.7 + 0.3 * (perf?.lodScale ?? 1)) * (perf?.decor === false ? 0.85 : 1);
    const strain = shared.haulStrainByPeer;
    strain.clear();
    for (const haul of state.activeHauls) {
      if (!strain.has(haul.leaderId)) strain.set(haul.leaderId, haul.strain01);
      for (const helper of haul.helperIds) if (!strain.has(helper)) strain.set(helper, haul.strain01);
    }
    collectSpeakingLifts(nowMs, shared.speakingLifts);

    // ---------- 近景 LOD 选择（按相机距离，带滞回与人数预算） ----------
    const near = shared.nearIds;
    near.clear();
    const selfId = town.self.id;
    const selfHidden = isSelfHiddenInView(state.cameraMode, state.isFirstPerson, state.viewMode);
    // 一次遍历收集本帧可见角色，后续 LOD 与标签阶段复用，不再重复遍历 Map 与重复调用 isHidden
    frameActors.length = 0;
    for (const actor of actors.values()) {
      if (town.isHidden(actor.ownerPeerId)) continue;
      if (actor.id === selfId && selfHidden) continue;
      frameActors.push(actor);
    }
    lodPoolUsed = 0;
    lodCandidates.length = 0;
    for (const actor of frameActors) {
      const isSelf = actor.id === selfId;
      const dist = isSelf ? -1 : Math.hypot(actor.pos.x - camera.position.x, actor.pos.z - camera.position.z);
      lodCandidates.push(lodEntry(actor.id, dist, isSelf));
    }
    selectActorLod({
      cameraMode: state.cameraMode, viewMode: state.viewMode, isFirstPerson: state.isFirstPerson,
      nearCap, nearDist, farDist, prevNear: shared.prevNear, candidates: lodCandidates,
    }, lodPicked, lodRest);
    for (const item of lodPicked) near.add(item.id);
    applyNearDiff(shared.prevNear, near, (id) => setActorNear(id, true), (id) => setActorNear(id, false));
    shared.prevNear.clear();
    for (const id of near) shared.prevNear.add(id);

    // ---------- 标签候选 + 远景实例 ----------
    labelBatch.setBudget(Math.round(profile.labelBudget * (perf?.labelBudgetScale ?? 1)));
    labelBatch.begin();
    farBatch.begin();
    const time = clock.elapsedTime;
    for (const actor of frameActors) {
      const isSelf = actor.id === selfId;
      const baseY = actor.pos.y + heightAt(actor.pos.x, actor.pos.z);
      if (!near.has(actor.id) && !isSelf) {
        const camDist = Math.hypot(actor.pos.x - camera.position.x, actor.pos.z - camera.position.z);
        if (camDist <= farDist) {
          farBatch.push(mbtiForSeed(actor.avatarSeed), actor.pos.x, baseY, actor.pos.z, actor.rotY, 1, actor.anim === 'walk', time);
        }
      }
      const labelDist = Math.hypot(actor.pos.x - town.self.pos.x, actor.pos.z - town.self.pos.z);
      if (labelDist > LABEL_CULL_DIST_M) continue;
      const clarity = clarityAt(labelDist);
      const name = cachedNameOf(actor, isSelf, state.isTuring);
      const spriteScale = state.viewMode === 'iso25d' ? 0.56 : 0.76;
      const keys = labelKeysOf(actor.id);
      if (name) {
        labelBatch.push(keys.name, 'name', name, state.isTuring ? undefined : KIND_BADGE[actor.kind], actor.pos.x, baseY + NAME_Y, actor.pos.z, spriteScale, 1, 20 + labelDist * 0.05);
      }
      const status = activityLabelFor(state.agentCards[actor.id]?.activity, nowMs);
      const overhead = overheadOf(actor, clarityStep(clarity), nowMs);
      if (overhead) {
        const speaking = !!actor.bubble && nowMs < actor.bubbleUntil && actor.kind !== 'sprite';
        const lift = (status ? ACTIVITY_LIFT_M : 0) + (speaking ? (shared.speakingLifts.get(actor.id) ?? 0) : 0);
        labelBatch.push(keys.bubble, 'bubble', overhead, undefined, actor.pos.x, baseY + BUBBLE_Y + lift, actor.pos.z, spriteScale, clarity, (speaking ? 4 : 8) + labelDist * 0.05);
      }
      if (status) {
        labelBatch.push(keys.activity, 'activity', status, undefined, actor.pos.x, baseY + BUBBLE_Y, actor.pos.z, spriteScale * 1.15, 1, 14 + labelDist * 0.05);
      }
    }
    labelBatch.end();
    farBatch.end();

    for (const update of actorUpdaters.values()) update(clock, dt, shared);
  });
  return null;
});
ActorFrameDriver.displayName = 'ActorFrameDriver';

export const ActorMesh = memo(({ id }: { id: string }) => {
  const town = useTown();
  // 本地玩家在第三人称 / 2.5D 下优先挣脱远景色假说：视角一显示自身就立即视为近景。
  const selfShown = useTownStore((s) => id === town.self.id && !isSelfHiddenInView(s.cameraMode, s.isFirstPerson, s.viewMode));
  const root = useRef<THREE.Group>(null);
  const torso = useRef<THREE.Group>(null);
  const crown = useRef<THREE.Mesh>(null);
  const selfRing = useRef<THREE.Mesh>(null);
  const handArtifact = useRef<THREE.Group>(null);
  const [wantNear, setWantNear] = useState<boolean>(() => getActorNear(id));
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
  const selfRingMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#ffe3a8', transparent: true, opacity: 0.72, depthWrite: false, toneMapped: false }), []);
  const phase = (seed % 100) / 10;
  const shadowRef = useRef<THREE.Mesh>(null);
  const blinkRef = useRef<THREE.Group>(null);
  const shadowTex = useMemo(ensureShadowTex, []);
  // 中心帧循环读取最新渲染状态；更新函数只注册一次（按 id 稳定）
  const latest = useRef({ mbtiRig, selfRingMat, phase, heldArtifactId, heldMicroSpec });
  latest.current.mbtiRig = mbtiRig;
  latest.current.selfRingMat = selfRingMat;
  latest.current.phase = phase;
  latest.current.heldArtifactId = heldArtifactId;
  latest.current.heldMicroSpec = heldMicroSpec;

  // 只有成为近景（或曾经成为近景）的角色才挂载完整网格与 MBTI 骨架；远景只由实例化代理渲染。
  // P3.4：近景状态双向跟随 LOD 选择（迟滞已在中心帧循环中处理）；离开近景后回落为远景实例，骨架随之释放。
  useEffect(() => {
    const off = subscribeActorNear(id, (near) => setWantNear(near));
    setWantNear(getActorNear(id));
    return off;
  }, [id]);
  // 挂载时序兜底：即使中心帧循环还没跑到，只要视角重新显示本地玩家就立刻唤醒近景近挂。
  useEffect(() => {
    if (shouldForceSelfNear(selfShown, getActorNear(id))) setActorNear(id, true);
  }, [id, selfShown]);

  // 供 headless 场景图冒烟断言读取的只读快照（不参与渲染逻辑）。
  useEffect(() => {
    setActorVisualEntry({ id, root: root.current, torso: torso.current, rigRoot: mbtiRig?.root ?? null, wantNear, seed, mbtiType });
  }, [id, wantNear, mbtiRig, seed, mbtiType]);
  useEffect(() => () => removeActorVisualEntry(id), [id]);

  useEffect(() => {
    if (!wantNear) {
      setMbtiRig(null);
      return;
    }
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
      // 清空状态中可能仍指向已释放骨架的引用，下次成为近景时重新构建
      setMbtiRig(null);
    };
  }, [mbtiType, wantNear]);

  useEffect(() => () => releaseAvatar(seed), [seed]);
  useEffect(() => () => selfRingMat.dispose(), [selfRingMat]);

  useEffect(() => {
    const update: ActorFrameUpdate = (clock, dt, shared) => {
      const actor = actors.get(id);
      const group = root.current;
      const torsoGroup = torso.current;
      if (!actor || !group || !torsoGroup) return;
      const st = shared.state;
      const isSelf = actor.id === town.self.id;
      const selfShownNow = isSelf && !isSelfHiddenInView(st.cameraMode, st.isFirstPerson, st.viewMode);
      // 本地玩家在可见视角下不受 nearIds 滞后影响，避免“近景未挂载 + 远景不代理”的隐身真空。
      if (!shared.nearIds.has(id) && !selfShownNow) {
        if (group.visible) group.visible = false;
        return;
      }
      const cur = latest.current;
      if (actor.heldArtifactId !== cur.heldArtifactId) setHeldArtifactId(actor.heldArtifactId);
      const { isMeshVisible, isFirstPerson, isLocked, cameraMode, metabolicByPeer } = st;
      const isSelfFp = cameraMode === '1p' || isFirstPerson;
      const isOverview = cameraMode === 'overview' || st.viewMode === 'observer';
      const strain01 = shared.haulStrainByPeer.get(actor.ownerPeerId);
      let haulAnim: { isHauling: boolean; strain01: number } | undefined;
      if (strain01 !== undefined) {
        shared.haulAnim.isHauling = true;
        shared.haulAnim.strain01 = strain01;
        haulAnim = shared.haulAnim;
      }
      // 俯瞰与第一人称均隐藏自身整个角色根组（含光环、皇冠、阴影、头饰），避免近裁剪穿模
      const visibility = resolveActorVisibility({
        isSelf, isFirstPerson: isSelfFp, isOverview, hidden: town.isHidden(actor.ownerPeerId), hasRig: !!cur.mbtiRig,
      });
      group.visible = visibility.rootVisible;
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
      const dist = Math.hypot(actor.pos.x - town.self.pos.x, actor.pos.z - town.self.pos.z);
      const isShown = !isSelf || !isSelfFp;
      torsoGroup.visible = visibility.torsoVisible;
      if (rig) rig.root.visible = visibility.rigVisible;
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
        shadowRef.current.scale.setScalar(Math.max(0.45, 1.0 - lift * 0.22));
        shadowRef.current.position.y = 0.03 - lift;
      }
      if (blinkRef.current) {
        const cycle = (clock.elapsedTime + cur.phase * 1.7) % 4.2;
        const isBlinking = !rig && dist <= DETAIL_CULL_DIST_M && cycle < 0.14;
        blinkRef.current.visible = isBlinking;
        if (isBlinking) {
          blinkRef.current.scale.set(1, Math.max(0.1, Math.sin((cycle / 0.14) * Math.PI)), 1);
        }
      }
      if (crown.current) {
        crown.current.visible = isShown && isMeshVisible && town.isArbiterActor(actor);
        if (crown.current.visible && dist <= DETAIL_CULL_DIST_M) crown.current.rotation.z = clock.elapsedTime;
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

  if (!shouldMountActorMesh(wantNear, selfShown)) return null;
  return (
    <group ref={root}>
      {mbtiRig && <primitive object={mbtiRig.root} />}
      <group ref={torso} scale={FRAME_SCALE}>
        <mesh geometry={avatar.body} material={actorMaterial} dispose={null} />
        <group ref={blinkRef} position={[0, 1.688, 0.193]} visible={false}>
          <mesh position={[-0.072, 0, 0]} geometry={SHARED_BLINK_GEO} material={SHARED_BLINK_MAT} dispose={null} />
          <mesh position={[0.072, 0, 0]} geometry={SHARED_BLINK_GEO} material={SHARED_BLINK_MAT} dispose={null} />
        </group>
        <mesh ref={(m) => void (limbs.current.cape = m)} geometry={avatar.cape} material={clothMaterial} position={[...CAPE_AT]} dispose={null} />
        {([['armL', 'foreL', -SHOULDER_X], ['armR', 'foreR', SHOULDER_X]] as const).map(([arm, fore, x]) => (
          <mesh key={arm} ref={(m) => void (limbs.current[arm] = m)} geometry={avatar.arm} material={actorMaterial} position={[x, SHOULDER_Y, 0]} dispose={null}>
            <mesh ref={(m) => void (limbs.current[fore] = m)} geometry={avatar[fore]} material={actorMaterial} position={[0, -ELBOW_DROP, 0]} dispose={null} />
          </mesh>
        ))}
        {([['legL', 'shinL', -LEG_X], ['legR', 'shinR', LEG_X]] as const).map(([leg, shin, x]) => (
          <mesh key={leg} ref={(m) => void (limbs.current[leg] = m)} geometry={avatar.thigh} material={actorMaterial} position={[x, HIP_Y, 0]} dispose={null}>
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
    </group>
  );
});
ActorMesh.displayName = 'ActorMesh';

export const ActorsLayer = () => {
  const ids = useTownStore((s) => s.actorIds);
  return (
    <>
      <ActorFrameDriver />
      <LabelBatchMesh />
      <ActorLodMeshes />
      {ids.map((id) => (actors.get(id)?.kind === 'sprite' ? <SpriteMesh key={id} id={id} /> : <ActorMesh key={id} id={id} />))}
    </>
  );
};
