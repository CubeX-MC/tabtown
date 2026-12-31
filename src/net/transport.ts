import { DEFAULT_ROOM_ID } from '../../packages/core/src/net/relays';
import {
  createWebRtcTransport,
  type CoreAuthedLink,
  type CoreLink,
  type CoreNetworkStats,
} from '../../packages/core/src/net/transport';
import type { EnvelopeSigner } from '../crypto/signing';
import type { EphemeralTransformPacket, LinkPayload, SignedEnvelope } from '../types/protocol';
import { APP_ID, chunkDistance, NAT_TIMEOUT_MS, OUT_OF_RANGE_LINK_MS } from '../types/world';
import { browserOnline } from './browserOnline';
import type { Reach } from './reach';
import { createRelayPool, type RelayConfig } from './relays';
import type { TurnServer } from './turn';
import { createEnvelopeGate, createRateLimiter, isActorOn, parseTransform, rateRuleFor } from './validator';

export type Link = CoreLink<ReturnType<typeof createEnvelopeGate>>;

export type AuthedLink = CoreAuthedLink<ReturnType<typeof createEnvelopeGate>>;

export interface TransportHandlers {
  onLinkUp: (link: AuthedLink) => void;
  onLinkDown: (link: AuthedLink) => void;
  onInterest: (link: AuthedLink) => void;
  onTransform: (packet: EphemeralTransformPacket, link: AuthedLink) => void;
  onEvent: (env: SignedEnvelope<LinkPayload>, link: AuthedLink) => void;
  onPulse: (raw: string) => void;
}

export type NetworkStats = CoreNetworkStats;

export interface TransportOptions {
  device?: string;
  roomId?: string;
  turn?: readonly TurnServer[];
  /** Checks whether this device can form direct WebRTC connections. */
  probe?: (iceServers: RTCIceServer[]) => Promise<Reach>;
}

/**
 * Browser P2P transport wrapper delegating 100% of signaling, DataChannel negotiation,
 * and wire framing to the shared `tabtown-core` WebRTC transport.
 */
export const createTransport = (
  config: RelayConfig,
  signer: EnvelopeSigner,
  handlers: TransportHandlers,
  { device = '', roomId = DEFAULT_ROOM_ID, turn = [], probe }: TransportOptions = {},
) =>
  createWebRtcTransport<LinkPayload, EphemeralTransformPacket>(
    config,
    signer,
    handlers as unknown as Parameters<typeof createWebRtcTransport<LinkPayload, EphemeralTransformPacket>>[2],
    {
      appId: APP_ID,
      roomId,
      pool: createRelayPool(config),
      device,
      turn,
      platform: { onOnline: browserOnline },
      ...(probe ? { probe: (servers) => probe(servers as RTCIceServer[]) } : {}),
      natTimeoutMs: NAT_TIMEOUT_MS,
      outOfRangeLinkMs: OUT_OF_RANGE_LINK_MS,
      validator: {
        createEnvelopeGate,
        createRateLimiter,
        parseTransform,
        isActorOn,
        rateRuleFor,
        chunkDistance,
      },
    },
  );

export type Transport = ReturnType<typeof createTransport>;
