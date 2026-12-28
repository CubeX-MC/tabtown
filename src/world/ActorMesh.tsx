import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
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
import { heightAt } from './relief';
import { SpriteMesh } from './SpriteMesh';
import { BUBBLE_STYLE, createTextSprite, NAME_STYLE } from './textSprite';
import { t } from '../i18n';

const KIND_BADGE: Record<ActorKind, string> = { human: '#c8553d', agent: '#4f8a8b', hybrid_afk: '#d9a441', sprite: '#8f8577' };
export const KIND_LABEL: Record<ActorKind, string> = { human: t('真人'), agent: t('临时居民'), hybrid_afk: t('模型代玩'), sprite: t('小精灵') };

const LEG_X = 0.088;
const NAME_Y = 2.12;
const BUBBLE_Y = 2.6;
/** 关掉图灵迷雾后，由模型操作的人在名字后面标明是哪一种 */
const nameOf = (actor: ActorRuntime, isSelf: boolean, isTuring: boolean): string => {
  if (actor.hearts !== null) return `${isSelf ? '' : `${actor.name} `}❤ ${actor.hearts}`;
  if (isSelf) return '';
  if (isTuring || actor.kind === 'human') return actor.name;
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
  const limbs = useRef<Limbs>({ armL: null, armR: null, legL: null, legR: null, shinL: null, shinR: null, foreL: null, foreR: null, cape: null });
  const gait = useRef(createGait());
  const seed = useTownStore((s) => s.avatarSeeds[id]) ?? actors.get(id)?.avatarSeed ?? 0;
  const avatar = useMemo(() => buildAvatar(seed), [seed]);
  const labels = useMemo(() => ({ name: createTextSprite(NAME_STYLE), bubble: createTextSprite(BUBBLE_STYLE) }), []);
  const phase = (seed % 100) / 10;

  useEffect(() => () => Object.values(avatar).forEach((g) => g.dispose()), [avatar]);
  useEffect(() => () => {
    labels.name.dispose();
    labels.bubble.dispose();
  }, [labels]);

  useFrame(({ clock }, dt) => {
    const actor = actors.get(id);
    const group = root.current;
    if (!actor || !group || !torso.current) return;
    const { isTuring, isMeshVisible, isFirstPerson, isLocked } = useTownStore.getState();
    group.visible = !town.isHidden(actor.ownerPeerId);
    if (!group.visible) return;
    group.position.set(actor.pos.x, actor.pos.y + heightAt(actor.pos.x, actor.pos.z), actor.pos.z);
    const t = clock.elapsedTime + phase;
    group.rotation.y = actor.rotY + spinOf(actor, t);
    animateActor(actor, torso.current, limbs.current, gait.current, { t, dt, support: actor.pos.y > 0 ? floorAt(actor.pos.x, actor.pos.z, actor.pos.y) : 0 });
    const isSelf = actor.id === town.self.id;
    // 渐隐连续变化，残缺分档变化：贴图只在跨档时重绘
    const clarity = clarityAt(Math.hypot(actor.pos.x - town.self.pos.x, actor.pos.z - town.self.pos.z));
    // 第一人称看不见自己；自己的名字只在切磋时显示体力
    torso.current.visible = !isSelf || !isFirstPerson;
    const [name, overhead] = [nameOf(actor, isSelf, isTuring), overheadOf(actor, clarityStep(clarity), Date.now())];
    labels.name.set(name, isTuring ? undefined : KIND_BADGE[actor.kind]);
    labels.bubble.set(overhead);
    labels.bubble.setOpacity(clarity);
    const isShown = !isSelf || !isFirstPerson;
    labels.name.sprite.visible = isShown && name !== '';
    labels.bubble.sprite.visible = isShown && overhead !== '';
    if (selfRing.current) {
      selfRing.current.visible = isSelf && !isFirstPerson && !isLocked && actor.pose !== 'lie' && actor.pose !== 'belly';
      selfRing.current.scale.setScalar(1 + Math.sin(clock.elapsedTime * 3) * 0.05);
    }
    if (crown.current) {
      crown.current.visible = isMeshVisible && town.isArbiterActor(actor);
      crown.current.rotation.z = clock.elapsedTime;
    }
  });

  return (
    <group ref={root}>
      <group ref={torso} scale={FRAME_SCALE}>
        <mesh geometry={avatar.body} material={actorMaterial} castShadow />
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
      <mesh ref={crown} position={[0, 2.02, 0]} rotation-x={Math.PI / 2} visible={false}>
        <torusGeometry args={[0.42, 0.045, 6, 24]} />
        <meshBasicMaterial color="#ffcf4a" toneMapped={false} />
      </mesh>
      <mesh ref={selfRing} position={[0, 0.06, 0]} rotation-x={-Math.PI / 2} visible={false}>
        <ringGeometry args={[0.52, 0.66, 40]} />
        <meshBasicMaterial color="#ffb84d" transparent opacity={0.9} depthWrite={false} toneMapped={false} />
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
