import { TOWN_CHUNK } from '../app/builder';
import type { Zone } from '../app/zone';
import { actors, type ActorRuntime } from '../state/actors';
import { ageOf, stageAt, type DecayStage } from '../state/decay';
import { describePlot } from '../state/voxelSync';
import { clustersOf } from '../state/voxelWorld';
import { resourceNodesForChunk } from '../../packages/core/src/protocol/items';
import { VOXEL_CHUNK_W } from '../../packages/core/src/protocol/voxels';
import { canNudge } from '../state/overlays';
import { useTownStore } from '../state/useTownStore';
import { answerTag, QUESTION_TAG } from '../types/tags';
import type { BulletinNote, ChunkKey, CitizenKind, PeerId, PlacedProp } from '../types/protocol';
import { chunkAt, chunkCenter, PREFABS, PROXIMITY_RADIUS } from '../types/world';
import { clockLabel, WEATHER_LABEL } from '../world/dayCycle';
import { translateSpatialContext } from './spatialTranslator';
import type { ArtifactBrief, BlueprintBrief, FurnitureBrief, HeardLine, NoteBrief, Perception, RuinBrief } from './types';

const MAX_BRIEFS = 12;
const MAX_FURNITURE = 40;
const DECAYING: readonly DecayStage[] = ['weathered', 'phantom'];

export interface Sensed {
  actor: ActorRuntime;
  persona: string;
  home: { x: number; z: number };
  isMoving: boolean;
  activity: string;
  citizenKind?: CitizenKind;
}

export interface SensesDeps {
  peerId: PeerId;
  zone: Zone;
  chunk: () => ChunkKey;
  isHidden: (id: PeerId) => boolean;
  isHushed: () => boolean;
}

/** 所有智能体共用的环境快照：每轮感知只算一次 */
export interface Surroundings {
  questions: NoteBrief[];
  cards: NoteBrief[];
  notes: NoteBrief[];
  ruins: RuinBrief[];
  blueprints: BlueprintBrief[];
  props: PlacedProp[];
  /** 这片街区里的方块作品，没有则为空 */
  blocks: string;
}

/** 把世界状态整理成可结构化克隆的感知数据 */
export const createSenses = ({ peerId, zone, chunk, isHidden, isHushed }: SensesDeps) => {
  const brief = (n: BulletinNote): NoteBrief => ({
    id: n.id, title: n.title, body: n.body, author: n.authorName, isMine: n.authorPeerId === peerId,
  });

  const survey = (): Surroundings => {
    const { knowledge, notes, props } = useTownStore.getState();
    const answered = new Set(knowledge.filter((k) => k.authorKind !== 'human').flatMap((k) => k.tags));
    return {
      props,
      blocks: describePlot(useTownStore.getState().plots[chunk()]),
      questions: knowledge.filter((k) => k.tags.includes(QUESTION_TAG) && !answered.has(answerTag(k.id))).slice(0, MAX_BRIEFS).map(brief),
      cards: knowledge.filter((k) => k.tags.length === 0).map(brief),
      notes: notes.slice(0, MAX_BRIEFS).map(brief),
      ruins: props
        .filter((p) => p.activationState !== 'blueprint')
        .map((p) => ({ p, ageMs: ageOf(p) }))
        .filter(({ ageMs }) => DECAYING.includes(stageAt(ageMs)))
        .sort((a, b) => b.ageMs - a.ageMs)
        .slice(0, MAX_BRIEFS)
        .map(({ p, ageMs }) => ({ id: p.id, name: p.label || PREFABS[p.prefabId].name, x: p.pos.x, z: p.pos.z, chunk: chunkAt(p.pos), ageMs })),
      blueprints: props
        .filter((p) => p.activationState === 'blueprint')
        .slice(0, MAX_BRIEFS)
        .map((p) => ({ id: p.id, name: p.label || PREFABS[p.prefabId].name, x: p.pos.x, z: p.pos.z, chunk: chunkAt(p.pos), required: p.requiredResonators ?? 3 })),
    };
  };

  const moverOf = (movedBy: string | undefined, me: ActorRuntime): Pick<FurnitureBrief, 'movedBy' | 'movedByName'> => {
    if (!movedBy) return { movedBy: null };
    if (movedBy === me.id) return { movedBy: 'me' };
    const mover = actors.get(movedBy);
    return { movedBy: mover?.kind === 'human' ? 'human' : 'agent', ...(mover && { movedByName: mover.name }) };
  };

  const furnitureFor = (me: ActorRuntime, props: readonly PlacedProp[]): FurnitureBrief[] =>
    props
      .filter((p) => canNudge(p) && chunkAt(p.pos) === chunkAt(me.pos) && stageAt(ageOf(p)) !== 'forgotten')
      .slice(0, MAX_FURNITURE)
      .map((p) => {
        const origin = p.originPos ?? p.pos;
        return { id: p.id, prefabId: p.prefabId, x: p.pos.x, z: p.pos.z, rotY: p.rotY, origin: { x: origin.x, z: origin.z }, ...moverOf(p.movedBy, me) };
      });

  const artifactBriefs = (actor: ActorRuntime): ArtifactBrief[] => {
    const { artifacts, props } = useTownStore.getState();
    return artifacts
      .flatMap((a) => {
        const spot = a.pos ?? (a.parentKind === 'prop' ? props.find((p) => p.id === a.parentId)?.pos : undefined);
        if (!spot) return [];
        const dist = Math.hypot(spot.x - actor.pos.x, spot.z - actor.pos.z);
        return dist <= 12 ? [{ artifactId: a.artifactId, name: a.name, stateText: a.stateText, ...(a.lastActionVerb && { lastActionVerb: a.lastActionVerb }), accessRule: a.accessRule, x: spot.x, z: spot.z, dist }] : [];
      })
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 6);
  };

  const perceive = ({ actor, persona, home, isMoving, activity, citizenKind }: Sensed, around: Surroundings, heard: HeardLine[] = []): Perception => {
    const curChunk = chunkAt(actor.pos);
    const store = useTownStore.getState();
    const center = chunkCenter(curChunk);
    const containerLockedIds = new Set(
      store.containers.filter((c) => c.durability > 0 && c.lockKind !== 'unlocked').map((c) => c.id),
    );
    const spatial = translateSpatialContext({
      pos: actor.pos,
      chunkOrigin: { x: center.x - VOXEL_CHUNK_W / 2, z: center.z - VOXEL_CHUNK_W / 2 },
      clusters: clustersOf(curChunk),
      groundItems: store.groundItems,
      resourceNodes: resourceNodesForChunk(curChunk),
      inventory: store.inventory,
      containerLockedIds,
    });
    return {
      agentId: actor.id, ownerPeerId: actor.ownerPeerId, ...(citizenKind && { citizenKind }), name: actor.name, kind: actor.kind, persona, pos: { ...actor.pos }, home, isMoving,
      isTownSquare: chunk() === TOWN_CHUNK, heard, chunk: curChunk, activity, isHushed: isHushed(),
      nearby: [...actors.values()]
        .filter((a) => a.id !== actor.id && a.kind !== 'sprite' && !isHidden(a.ownerPeerId))
        .map((a) => ({ id: a.id, peerId: a.ownerPeerId, name: a.name, kind: a.kind, pos: { ...a.pos }, anim: a.anim, dist: Math.hypot(a.pos.x - actor.pos.x, a.pos.z - actor.pos.z) }))
        .filter((a) => a.dist < PROXIMITY_RADIUS)
        .sort((a, b) => a.dist - b.dist)
        .slice(0, MAX_BRIEFS),
      notes: around.notes, questions: around.questions, knowledge: around.cards, ruins: around.ruins, blueprints: around.blueprints,
      artifacts: artifactBriefs(actor),
      furniture: furnitureFor(actor, around.props),
      ...(around.blocks && { blocks: around.blocks }),
      ...(spatial.promptText && { spatialSummary: spatial.promptText }),
      ...(spatial.hints.length && { spatialHints: spatial.hints }),
      timeLabel: clockLabel(zone.clock.seconds()), weatherLabel: WEATHER_LABEL[zone.clock.weather()],
    };
  };

  return { survey, perceive, furnitureFor };
};
export type Senses = ReturnType<typeof createSenses>;
