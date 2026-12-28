import { isEnvelopeShape, verifyEnvelope, type EnvelopeSigner } from '../crypto/signing';
import { createWorldClock, electArbiter, type ArbiterCandidate } from '../net/arbiter';
import { parseJson } from '../net/relaySocket';
import type { AuthedLink, Transport } from '../net/transport';
import { createRateLimiter } from '../net/validator';
import type { ArbiterHeartbeatPayload, ChunkKey, GlobalPulsePayload } from '../types/protocol';
import { ARBITER_HEARTBEAT_MS, GLOBAL_PULSE_MS, isChunkKey } from '../types/world';

/** 新来者先旁听再参选：保证接管时延续现任仲裁者的时间，而不是把它带偏 */
const GRACE_MS = 3_000;
const PULSE_TTL_MS = 3 * GLOBAL_PULSE_MS;
const PULSE_RATE = { limit: 40, windowMs: 10_000 };
const MAX_PULSE_ONLINE = 500;

const isPulse = (v: unknown): v is GlobalPulsePayload => {
  const p = v as Partial<GlobalPulsePayload> | null;
  return p?.type === 'global_pulse' && isChunkKey(p.chunk) && Number.isInteger(p.online) &&
    p.online! >= 0 && p.online! <= MAX_PULSE_ONLINE;
};

/** 区块级公共节奏：仲裁者选举、昼夜心跳、全局热力图。 */
export interface ZoneNatives {
  beacon: () => GlobalPulsePayload['natives'];
  onBeacon: (chunk: ChunkKey) => void;
}

export const createZone = (signer: EnvelopeSigner, transport: () => Transport, device = '', natives?: ZoneNatives) => {
  const clock = createWorldClock();
  const limiter = createRateLimiter();
  const heat = new Map<ChunkKey, { online: number; at: number }>();
  let chunk: ChunkKey = '0_0';
  let enteredAt = Date.now();
  let arbiter: ArbiterCandidate | null = null;
  let lastHeartbeat = 0;
  let lastPulse = 0;

  const neighbours = () => transport().links().filter((l) => l.chunk === chunk);
  /** 按人数计：同一身份的几台设备只算一位 */
  const online = () => new Set([signer.peerId, ...neighbours().map((l) => l.peerId)]).size;
  const isMe = (c: Pick<ArbiterCandidate, 'peerId' | 'device'> | null) => c?.peerId === signer.peerId && c.device === device;

  const elect = (now: number): ArbiterCandidate | null => {
    const peers = neighbours().filter((l) => now - l.connectedAt > GRACE_MS);
    const isSelfEligible = peers.length === 0 || now - enteredAt > GRACE_MS;
    return electArbiter(
      [...peers.map((l) => ({ peerId: l.peerId, device: l.device, lastSeen: l.lastSeen })),
        ...(isSelfEligible ? [{ peerId: signer.peerId, device, lastSeen: now }] : [])],
      chunk,
      now,
    );
  };

  return {
    clock,
    arbiter: (): Pick<ArbiterCandidate, 'peerId' | 'device'> | null => arbiter,
    isLeading: () => isMe(arbiter),
    online,
    enter: (next: ChunkKey) => {
      chunk = next;
      enteredAt = Date.now();
    },
    onHeartbeat: (payload: ArbiterHeartbeatPayload, sender: Pick<AuthedLink, 'peerId' | 'device'>) => {
      if (payload.chunk === chunk && arbiter && sender.peerId === arbiter.peerId && sender.device === arbiter.device) clock.follow(payload.worldTimeSeconds, payload.weather);
    },
    onPulse: (raw: string) => {
      if (!limiter.allow('pulse', PULSE_RATE)) return;
      const env = parseJson(raw);
      if (!isEnvelopeShape(env) || !isPulse(env.payload)) return;
      if (Math.abs(Date.now() - env.timestamp) > PULSE_TTL_MS || !verifyEnvelope(env)) return;
      heat.set(env.payload.chunk, { online: env.payload.online, at: Date.now() });
      if (Array.isArray(env.payload.natives) && env.payload.natives.length) natives?.onBeacon(env.payload.chunk);
    },
    heatmap: () => {
      const now = Date.now();
      for (const [key, { at }] of heat) if (now - at > PULSE_TTL_MS) heat.delete(key);
      const remote = [...heat].filter(([key]) => key !== chunk).map(([key, { online }]) => ({ chunk: key, online }));
      return [{ chunk, online: online() }, ...remote].sort((a, b) => b.online - a.online);
    },
    update: (now: number) => {
      const next = elect(now);
      const wasLeading = isMe(arbiter);
      arbiter = next;
      if (!isMe(next)) return;
      if (!wasLeading) clock.lead();
      if (now - lastHeartbeat >= ARBITER_HEARTBEAT_MS) {
        lastHeartbeat = now;
        const payload: ArbiterHeartbeatPayload = {
          type: 'arbiter_heartbeat', chunk, worldTimeSeconds: clock.seconds(), weather: clock.weather(),
        };
        transport().broadcast(payload, (l) => l.chunk === chunk);
      }
      if (now - lastPulse >= GLOBAL_PULSE_MS && now - enteredAt > GRACE_MS) {
        lastPulse = now;
        const waiting = natives?.beacon();
        const pulse: GlobalPulsePayload = { type: 'global_pulse', chunk, online: online(), ...(waiting?.length && { natives: waiting }) };
        transport().publishPulse(JSON.stringify(signer.sign(pulse)));
      }
    },
  };
};

export type Zone = ReturnType<typeof createZone>;
