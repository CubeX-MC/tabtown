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
import { buildAvatar, CAPE_AT, ELBOW_DROP, FRAME_SCALE, HIP_Y, KNEE_DROP, SHOULDER_X, SHOULDER_Y } from './avatar';
import { floorAt } from './blockWalls';
import { actorMaterial, clothMaterial } from './geometry';
import { animateMbtiRig, buildMbtiRig, loadMbtiTemplates, mbtiForSeed, type MbtiRig } from './mbtiAvatars';
import { MicroGeometryMesh } from './MicroGeometryMesh';
import { heightAt } from './relief';
import { SpriteMesh } from './SpriteMesh';
import { BUBBLE_Y, bubbleLift } from './bubblePick';
import { BUBBLE_STYLE, createTextSprite, NAME_STYLE } from './textSprite';
import { t } from '../i18n';

const KIND_BADGE: Record<ActorKind, string> = { human: '#c8553d', agent: '#4f8a8b', hybrid_afk: '#d9a441', sprite: '#8f8577' };
export const KIND_LABEL: Record<ActorKind, string> = { human: t('真人'), agent: t('主权公民'), hybrid_afk: t('模型代玩'), sprite: t('小精灵') };

const LEG_X = 0.088;
const NAME_Y = 2.08;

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

export const ActorMesh = memo(({ id }: { id: string }) => {
  const town = useTown();
  const root = useRef<THREE.Group>(null);
  const torso = useRef<THREE.Group>(null);
  const crown = useRef<THREE.Mesh>(null);
  const selfRing = useRef<THREE.Mesh>(null);
  const handArtifact = useRef<THREE.Group>(null);
  const artifacts = useTownStore((s) => s.artifacts);
  const limbs = useRef<Limbs>({ armL: null, armR: null, legL: null, legR: null, shinL: null, shinR: null, foreL: null, foreR: null, cape: null });
  const gait = useRef(createGait());
  const veil = useRef<THREE.Mesh>(null);
  const sos = useRef<THREE.Mesh>(null);
  const seed = useTownStore((s) => s.avatarSeeds[id]) ?? actors.get(id)?.avatarSeed ?? 0;
  const mbtiType = mbtiForSeed(seed);
  const avatar = useMemo(() => buildAvatar(seed), [seed]);
  const [mbtiRig, setMbtiRig] = useState<MbtiRig | null>(null);
  const labels = useMemo(() => ({ name: createTextSprite(NAME_STYLE), bubble: createTextSprite(BUBBLE_STYLE) }), []);
  const phase = (seed % 100) / 10;
  const shadowRef = useRef<THREE.Mesh>(null);
  const blinkRef = useRef<THREE.Group>(null);
  const shadowTex = useMemo(contactShadowTexture, []);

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

  useEffect(() => () => Object.values(avatar).forEach((g) => g.dispose()), [avatar]);
  useEffect(() => () => {
    labels.name.dispose();
    labels.bubble.dispose();
  }, [labels]);

  useFrame(({ clock }, dt) => {
    const actor = actors.get(id);
    const group = root.current;
    if (!actor || !group || !torso.current) return;
    const { isTuring, isMeshVisible, isFirstPerson, isLocked, viewMode, cameraMode, metabolicByPeer, activeHauls } = useTownStore.getState();
    const isSelf = actor.id === town.self.id;
    const isSelfFp = cameraMode === '1p' || isFirstPerson;
    const isOverview = cameraMode === 'overview' || viewMode === 'observer';
    const activeHaul = activeHauls.find((h) => h.leaderId === actor.ownerPeerId || h.helperIds.includes(actor.ownerPeerId));
    const haulAnim = activeHaul ? { isHauling: true, strain01: activeHaul.strain01 } : undefined;
    // 俯瞰与第一人称均隐藏自身整个角色根组（含光环、皇冠、阴影、头饰），避免近裁剪穿模
    group.visible = !town.isHidden(actor.ownerPeerId) && !(isSelf && (isOverview || isSelfFp));
    if (!group.visible) return;
    // v2.1 代谢视觉反馈：观测模式下微弱公民轻度缩放提示边缘态，共鸣态呈现光环
    const tier = metabolicByPeer[actor.ownerPeerId]?.tier;
    const obsScale = isOverview && tier === 'faint' ? 0.9 : 1;
    torso.current.scale.setScalar(FRAME_SCALE * obsScale);
    // 休眠的原住民：低饱和的半透明光晕罩住静坐的身形
    if (veil.current) veil.current.visible = actor.id.startsWith('native:') && actor.anim === 'sit';
    group.position.set(actor.pos.x, actor.pos.y + heightAt(actor.pos.x, actor.pos.z), actor.pos.z);
    const t = clock.elapsedTime + phase;
    group.rotation.y = actor.rotY + spinOf(actor, t);
    if (mbtiRig) {
      mbtiRig.root.scale.setScalar(obsScale);
      animateMbtiRig(mbtiRig, actor, t, dt, gait.current, haulAnim);
      if (actor.pose === 'crouch') mbtiRig.root.scale.y = obsScale * 0.78;
    } else {
      animateActor(actor, torso.current, limbs.current, gait.current, { t, dt, support: actor.pos.y > 0 ? floorAt(actor.pos.x, actor.pos.z, actor.pos.y) : 0, haul: haulAnim });
    }
    // 渐隐连续变化，残缺分档变化：贴图只在跨档时重绘
    const clarity = clarityAt(Math.hypot(actor.pos.x - town.self.pos.x, actor.pos.z - town.self.pos.z));
    // 第一人称看不见自己
    const isShown = !isSelf || !isSelfFp;
    torso.current.visible = isShown && !mbtiRig;
    if (mbtiRig) mbtiRig.root.visible = isShown;
    const [name, overhead] = [nameOf(actor, isSelf, isTuring), overheadOf(actor, clarityStep(clarity), Date.now())];
    const spriteScale = viewMode === 'iso25d' ? 0.56 : 0.76;
    labels.name.setScale(spriteScale);
    labels.bubble.setScale(spriteScale);
    labels.name.set(name, isTuring ? undefined : KIND_BADGE[actor.kind]);
    labels.bubble.set(overhead);
    labels.bubble.setOpacity(clarity);
    labels.name.sprite.visible = isShown && name !== '';
    labels.bubble.sprite.visible = isShown && overhead !== '';
    labels.bubble.sprite.position.y = BUBBLE_Y + bubbleLift(actor, Date.now());
    if (sos.current) {
      const down = actor.vitalState === 'downed' || actor.hp === 0 || actor.pose === 'down';
      sos.current.visible = down;
      const pulse = 1 + Math.sin(clock.elapsedTime * 4) * 0.12;
      sos.current.scale.setScalar(pulse);
    }
    if (selfRing.current) {
      const isResonant = isOverview && tier === 'resonant';
      selfRing.current.visible = isShown && (isResonant || (isSelf && !isSelfFp && !isLocked && actor.pose !== 'lie' && actor.pose !== 'belly'));
      selfRing.current.scale.setScalar(1 + Math.sin(clock.elapsedTime * 2.8) * 0.045);
      const ringMat = selfRing.current.material as THREE.MeshBasicMaterial;
      ringMat.color.set(isResonant ? '#38d3b5' : '#ffe3a8');
      ringMat.opacity = isResonant ? 0.85 : 0.72;
    }
    if (shadowRef.current) {
      const lift = Math.max(0, actor.pos.y);
      const s = Math.max(0.45, 1.0 - lift * 0.22);
      shadowRef.current.scale.setScalar(s);
      shadowRef.current.position.y = 0.03 - lift;
      (shadowRef.current.material as THREE.MeshBasicMaterial).opacity = Math.max(0.18, 0.92 - lift * 0.28);
    }
    if (blinkRef.current) {
      // Subtle natural eye blink ~every 4.2s on procedural avatar face
      const cycle = (clock.elapsedTime + phase * 1.7) % 4.2;
      const isBlinking = !mbtiRig && cycle < 0.14;
      blinkRef.current.visible = isBlinking;
      if (isBlinking) {
        const lid = Math.sin((cycle / 0.14) * Math.PI);
        blinkRef.current.scale.set(1, Math.max(0.1, lid), 1);
      }
    }
    if (crown.current) {
      crown.current.visible = isShown && isMeshVisible && town.isArbiterActor(actor);
      crown.current.rotation.z = clock.elapsedTime;
    }
    if (handArtifact.current) {
      handArtifact.current.visible = isShown && !!actor.heldArtifactId && !actor.isStaggered;
      for (const child of handArtifact.current.children) {
        child.visible = child.name === actor.heldArtifactId;
      }
    }
  });

  return (
    <group ref={root}>
      {mbtiRig && <primitive object={mbtiRig.root} />}
      <group ref={torso} scale={FRAME_SCALE}>
        <mesh geometry={avatar.body} material={actorMaterial} castShadow />
        <group ref={blinkRef} position={[0, 1.688, 0.193]} visible={false}>
          <mesh position={[-0.072, 0, 0]}>
            <boxGeometry args={[0.042, 0.038, 0.008]} />
            <meshBasicMaterial color="#e8b893" />
          </mesh>
          <mesh position={[0.072, 0, 0]}>
            <boxGeometry args={[0.042, 0.038, 0.008]} />
            <meshBasicMaterial color="#e8b893" />
          </mesh>
        </group>
        <mesh ref={(m) => void (limbs.current.cape = m)} geometry={avatar.cape} material={clothMaterial} position={[...CAPE_AT]} castShadow />
        {([['armL', 'foreL', -SHOULDER_X], ['armR', 'foreR', SHOULDER_X]] as const).map(([arm, fore, x]) => (
          <mesh key={arm} ref={(m) => void (limbs.current[arm] = m)} geometry={avatar.arm} material={actorMaterial} position={[x, SHOULDER_Y, 0]} castShadow>
            <mesh ref={(m) => void (limbs.current[fore] = m)} geometry={avatar[fore]} material={actorMaterial} position={[0, -ELBOW_DROP, 0]} castShadow />
          </mesh>
        ))}
        {([['legL', 'shinL', -LEG_X], ['legR', 'shinR', LEG_X]] as const).map(([leg, shin, x]) => (
          <mesh key={leg} ref={(m) => void (limbs.current[leg] = m)} geometry={avatar.thigh} material={actorMaterial} position={[x, HIP_Y, 0]} castShadow>
            <mesh ref={(m) => void (limbs.current[shin] = m)} geometry={avatar.shin} material={actorMaterial} position={[0, -KNEE_DROP, 0]} castShadow />
          </mesh>
        ))}
      </group>
      <group ref={handArtifact} position={[0.34, 0.84, 0.24]} visible={false}>
        {artifacts
          .filter((a) => a.microGeo && a.portable && a.parentKind === 'actor_inventory')
          .map((a) => (
            <group key={a.artifactId} name={a.artifactId} visible={false}>
              <MicroGeometryMesh spec={a.microGeo!} held />
            </group>
          ))}
      </group>
      <mesh ref={veil} position={[0, 0.7, 0]} visible={false} renderOrder={3}>
        <sphereGeometry args={[0.85, 16, 12]} />
        <meshBasicMaterial color="#aeb4c6" transparent opacity={0.34} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={crown} position={[0, 2.02, 0]} rotation-x={Math.PI / 2} visible={false}>
        <torusGeometry args={[0.42, 0.045, 6, 24]} />
        <meshBasicMaterial color="#ffcf4a" toneMapped={false} />
      </mesh>
      {shadowTex && (
        <mesh ref={shadowRef} position={[0, 0.03, 0]} rotation-x={-Math.PI / 2} renderOrder={0}>
          <planeGeometry args={[1.18, 1.18]} />
          <meshBasicMaterial map={shadowTex} transparent depthWrite={false} />
        </mesh>
      )}
      <mesh ref={sos} position={[0, 1.15, 0]} rotation-x={-Math.PI / 2} visible={false}>
        <ringGeometry args={[0.28, 0.4, 24]} />
        <meshBasicMaterial color="#ff6a4a" transparent opacity={0.85} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={selfRing} position={[0, 0.05, 0]} rotation-x={-Math.PI / 2} visible={false}>
        <ringGeometry args={[0.56, 0.625, 48]} />
        <meshBasicMaterial color="#ffe3a8" transparent opacity={0.72} depthWrite={false} toneMapped={false} />
      </mesh>
      <primitive object={labels.name.sprite} position={[0, NAME_Y, 0]} />
      <primitive object={labels.bubble.sprite} position={[0, BUBBLE_Y, 0]} renderOrder={2} />
    </group>
  );
});
ActorMesh.displayName = 'ActorMesh';

export const ActorsLayer = () => {
  const ids = useTownStore((s) => s.actorIds);
  return <>{ids.map((id) => (actors.get(id)?.kind === 'sprite' ? <SpriteMesh key={id} id={id} /> : <ActorMesh key={id} id={id} />))}</>;
};
