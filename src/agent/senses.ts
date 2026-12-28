import { TOWN_CHUNK } from '../app/builder';
import type { Zone } from '../app/zone';
import { actors, type ActorRuntime } from '../state/actors';
import { ageOf, stageAt, type DecayStage } from '../state/decay';
import { canNudge } from '../state/overlays';
import { useTownStore } from '../state/useTownStore';
import { answerTag, QUESTION_TAG } from '../types/tags';
import type { AgentQuirk, BulletinNote, ChunkKey, PeerId, PlacedProp } from '../types/protocol';
import { chunkAt, PREFABS, PROXIMITY_RADIUS } from '../types/world';
import { clockLabel, WEATHER_LABEL } from '../world/dayCycle';
import type { FurnitureBrief, HeardLine, NoteBrief, Perception, RuinBrief } from './types';

const MAX_BRIEFS = 12;
const MAX_FURNITURE = 40;
const DECAYING: readonly DecayStage[] = ['weathered', 'phantom'];

export interface Sensed {
  actor: ActorRuntime;
  persona: string;
  home: { x: number; z: number };
  quirk: AgentQuirk;
  isMoving: boolean;
  activity: string;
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
  props: PlacedProp[];
}

/** 把世界状态整理成可结构化克隆的感知数据 */
export const createSenses = ({ peerId, zone, chunk, isHidden, isHushed }: SensesDeps) => {
  const brief = (n: BulletinNote): NoteBrief => ({
    id: n.id, title: n.title, body: n.body, author: n.authorName, isMine: n.authorPeerId === peerId, isHuman: n.authorKind === 'human' && !n.isPoeticReplyTo,
  });

  const survey = (): Surroundings => {
    const { knowledge, notes, props } = useTownStore.getState();
    const answered = new Set(knowledge.filter((k) => k.authorKind !== 'human').flatMap((k) => k.tags));
    const versed = new Set(notes.map((n) => n.isPoeticReplyTo));
    return {
      props,
      questions: knowledge.filter((k) => k.tags.includes(QUESTION_TAG) && !answered.has(answerTag(k.id))).slice(0, MAX_BRIEFS).map(brief),
      cards: knowledge.filter((k) => k.tags.length === 0).map(brief),
      notes: notes.slice(0, MAX_BRIEFS).map((n) => ({ ...brief(n), hasPoem: versed.has(n.id) })),
      ruins: props
        .filter((p) => p.activationState !== 'blueprint')
        .map((p) => ({ p, ageMs: ageOf(p) }))
        .filter(({ ageMs }) => DECAYING.includes(stageAt(ageMs)))
        .sort((a, b) => b.ageMs - a.ageMs)
        .slice(0, MAX_BRIEFS)
        .map(({ p, ageMs }) => ({ id: p.id, name: p.label || PREFABS[p.prefabId].name, x: p.pos.x, z: p.pos.z, chunk: chunkAt(p.pos), ageMs })),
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

  const perceive = ({ actor, persona, home, quirk, isMoving, activity }: Sensed, around: Surroundings, heard: HeardLine[] = []): Perception => ({
    agentId: actor.id, name: actor.name, kind: actor.kind, persona, pos: { ...actor.pos }, home, isMoving,
    isTownSquare: chunk() === TOWN_CHUNK, heard, chunk: chunkAt(actor.pos), quirk, activity, isHushed: isHushed(),
    nearby: [...actors.values()]
      .filter((a) => a.id !== actor.id && !isHidden(a.ownerPeerId))
      .map((a) => ({ id: a.id, name: a.name, kind: a.kind, pos: { ...a.pos }, anim: a.anim, dist: Math.hypot(a.pos.x - actor.pos.x, a.pos.z - actor.pos.z) }))
      .filter((a) => a.dist < PROXIMITY_RADIUS)
      .sort((a, b) => a.dist - b.dist)
      .slice(0, MAX_BRIEFS),
    notes: around.notes, questions: around.questions, knowledge: around.cards, ruins: around.ruins,
    furniture: furnitureFor(actor, around.props),
    hasRealLlm: (() => { const e = useTownStore.getState().engine; return e.tier > 0 && e.state === 'ready'; })(),
    timeLabel: clockLabel(zone.clock.seconds()), weatherLabel: WEATHER_LABEL[zone.clock.weather()],
  });

  return { survey, perceive };
};
