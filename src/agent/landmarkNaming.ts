import type { SemanticLandmark } from '../../packages/core/src/protocol/landmarks';
import { fenceWorldText } from '../../packages/core/src/protocol/v2_1';
import type { ChatMessage } from './types';
import { t } from '../i18n';

/** Lightweight natural-wonder naming prompt helpers (browser AgentBrain worker). */
export const MAX_WONDER_NAME_CHARS = 24;
export const LANDMARK_NAME_TOKENS = 32;

export interface NaturalWonderBrief {
  id: string;
  kind: string;
  x: number;
  z: number;
  dist: number;
}

/** Active, still-unnamed natural wonder sites within sight range, closest first. */
export const unnamedNaturalWondersNear = (
  landmarks: readonly SemanticLandmark[],
  pos: { x: number; z: number },
  sightRangeM = 28,
): NaturalWonderBrief[] => {
  const out: NaturalWonderBrief[] = [];
  for (const lm of landmarks) {
    if (lm.source !== 'natural' || lm.status !== 'active' || lm.canonical_name !== null) continue;
    const dist = Math.hypot(lm.pos.x - pos.x, lm.pos.z - pos.z);
    if (dist > sightRangeM) continue;
    out.push({
      id: lm.id,
      kind: lm.kind,
      x: Math.round(lm.pos.x * 10) / 10,
      z: Math.round(lm.pos.z * 10) / 10,
      dist: Math.round(dist * 10) / 10,
    });
  }
  return out.sort((a, b) => a.dist - b.dist || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
};

/** Trim model chatter around a proposed landmark name; returns null when nothing usable remains. */
export const cleanLandmarkName = (raw: string): string | null => {
  const stripWrapping = (value: string) => value
    .replace(/^[\s"'“”‘’「」『』《》【】\[\]()（）]+/, '')
    .replace(/[\s"'“”‘’「」『』《》【】\[\]()（）]+$/, '');
  const withoutFence = raw.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim();
  const firstLine = withoutFence.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
  const withoutLabel = firstLine.replace(/^(?:name|名称|名字|地标名)\s*[:：]\s*/i, '').trim();
  let name = stripWrapping(withoutLabel).replace(/[。.!！?？,，;；:：]+$/g, '').trim();
  name = stripWrapping(name).replace(/[。.!！?？,，;；:：]+$/g, '').trim();
  const cleaned = name.replace(/\s+/g, ' ').slice(0, MAX_WONDER_NAME_CHARS).trim();
  return cleaned.length > 0 ? cleaned : null;
};

export const parseLandmarkNamingOutput = cleanLandmarkName;

export const buildLandmarkNamingPrompt = (
  me: { name: string; persona: string } | null,
  wonder: NaturalWonderBrief,
): ChatMessage[] => {
  const name = fenceWorldText('name', me?.name || t('居民'), 24);
  const persona = fenceWorldText('persona', me?.persona || t('好奇友善的居民'), 200);
  const kind = fenceWorldText('kind', wonder.kind, 24);
  return [
    { role: 'system', content: t('我是{0}，TabTown 的居民。人设：{1}。', name, persona) },
    {
      role: 'user',
      content: t('我在 ({0}, {1}) 附近发现了一处还没名字的自然奇观「{2}」，离我约 {3} 米。请用一个简短、有画面感的名字称呼它（不超过 12 个字或词），只回复名字本身，不要引号、句号或解释。', wonder.x, wonder.z, kind, wonder.dist),
    },
  ];
};
