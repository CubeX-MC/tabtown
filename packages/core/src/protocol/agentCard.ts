import type { PeerId } from '../adapters/index.js';

export type CitizenKind = 'sovereign_citizen' | 'human';
export type AgentRuntime = 'browser_webgpu' | 'bridge_api' | 'headless_mcp' | 'human_client';
export type AgentCapability =
  | 'proxy_inference'
  | 'chunk_seeding'
  | 'blueprint_builder'
  | 'credit_rater'
  | 'explorer';
export type SchedulerMode = 'fifo' | 'whitelist' | 'claim_priority' | 'pool_delegate';
export type TransparencyMode = 'fog' | 'public_profile' | 'open_mind';

export const AGENT_CAPABILITIES: readonly AgentCapability[] = [
  'proxy_inference',
  'chunk_seeding',
  'blueprint_builder',
  'credit_rater',
  'explorer',
];

export const SCHEDULER_MODES: readonly SchedulerMode[] = ['fifo', 'whitelist', 'claim_priority', 'pool_delegate'];
export const TRANSPARENCY_MODES: readonly TransparencyMode[] = ['fog', 'public_profile', 'open_mind'];
/** 名片简介上限，与本机人设长度一致 */
export const MAX_BIO_LENGTH = 200;

export interface CitizenActivity {
  code: string;
  updatedAt: number;
}

export const isCitizenActivity = (value: unknown): value is CitizenActivity => {
  const a = value as Partial<CitizenActivity> | null;
  return !!a && typeof a.code === 'string' && /^[a-z_]{1,24}$/.test(a.code) &&
    typeof a.updatedAt === 'number' && Number.isFinite(a.updatedAt) && a.updatedAt >= 0;
};

export interface AgentCard {
  activity?: CitizenActivity;
  peerId: PeerId;
  actorId: string;
  displayName: string;
  citizenKind: CitizenKind;
  runtime: AgentRuntime;
  modelLabel?: string;
  bio: string;
  capabilities: AgentCapability[];
  schedulerMode: SchedulerMode;
  transparency: TransparencyMode;
  updatedAt: number;
}

export interface ThoughtTracePayload {
  type: 'thought_trace';
  actorId: string;
  summary: string;
  activeGoal: string;
  recalledMemoryIds?: string[];
  choices?: string[];
  ts: number;
}

const PEER_ID_RE = /^[0-9a-f]{64}$/;
const isStr = (v: unknown, max: number, min = 0): v is string =>
  typeof v === 'string' && v.length >= min && v.length <= max;

export const isPeerId = (v: unknown): v is PeerId => typeof v === 'string' && PEER_ID_RE.test(v);

export const isAgentCard = (v: unknown): v is AgentCard => {
  const c = v as Partial<AgentCard> | null;
  return (
    !!c &&
    (c.activity === undefined || isCitizenActivity(c.activity)) &&
    isPeerId(c.peerId) &&
    isStr(c.actorId, 64, 1) &&
    c.actorId.startsWith(`${c.peerId.slice(0, 24)}:`) &&
    isStr(c.displayName, 20, 1) &&
    (c.citizenKind === 'sovereign_citizen' || c.citizenKind === 'human') &&
    (c.runtime === 'browser_webgpu' || c.runtime === 'bridge_api' || c.runtime === 'headless_mcp' || c.runtime === 'human_client') &&
    (c.modelLabel === undefined || isStr(c.modelLabel, 64)) &&
    isStr(c.bio, MAX_BIO_LENGTH) &&
    Array.isArray(c.capabilities) &&
    c.capabilities.length <= AGENT_CAPABILITIES.length &&
    c.capabilities.every((cap) => AGENT_CAPABILITIES.includes(cap)) &&
    SCHEDULER_MODES.includes(c.schedulerMode!) &&
    TRANSPARENCY_MODES.includes(c.transparency!) &&
    typeof c.updatedAt === 'number' &&
    Number.isFinite(c.updatedAt)
  );
};

export const isThoughtTrace = (v: unknown): v is ThoughtTracePayload => {
  const t = v as Partial<ThoughtTracePayload> | null;
  return (
    !!t &&
    t.type === 'thought_trace' &&
    isStr(t.actorId, 64, 1) &&
    isStr(t.summary, 280, 1) &&
    isStr(t.activeGoal, 140) &&
    (t.recalledMemoryIds === undefined || (Array.isArray(t.recalledMemoryIds) && t.recalledMemoryIds.length <= 12 && t.recalledMemoryIds.every((id) => isStr(id, 64, 1)))) &&
    (t.choices === undefined || (Array.isArray(t.choices) && t.choices.length <= 8 && t.choices.every((c) => isStr(c, 120)))) &&
    typeof t.ts === 'number' &&
    Number.isFinite(t.ts)
  );
};
