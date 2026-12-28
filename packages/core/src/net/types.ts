/**
 * Zero-DOM platform adapter and WebRTC/WebSocket structural interfaces for tabtown-core.
 * Both browser native globals and Node.js (`node-datachannel/polyfill` + built-in `WebSocket`) satisfy these interfaces.
 */

export interface WebSocketMessageEventLike {
  readonly data: unknown;
}

export interface WebSocketLike {
  readonly readyState: number;
  binaryType: string;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: WebSocketMessageEventLike) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror?: ((event: unknown) => void) | null;
  send: (data: string | Uint8Array<ArrayBuffer> | ArrayBuffer) => void;
  close: () => void;
}

export interface WebSocketConstructor {
  readonly OPEN?: number;
  readonly CONNECTING?: number;
  new (url: string, protocols?: string | string[]): WebSocketLike;
}

export interface RTCIceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface RTCDataChannelInitLike {
  negotiated?: boolean;
  id?: number;
  ordered?: boolean;
  maxRetransmits?: number;
  maxPacketLifeTime?: number;
  protocol?: string;
}

export interface RTCDataChannelMessageEventLike {
  readonly data: unknown;
}

export interface RTCDataChannelLike {
  readonly readyState: string;
  readonly bufferedAmount: number;
  onmessage: ((event: RTCDataChannelMessageEventLike) => void) | null;
  send: (data: string | Uint8Array<ArrayBuffer> | ArrayBuffer) => void;
  close: () => void;
}

export interface RTCPeerConnectionLike {
  createDataChannel: (label: string, init?: RTCDataChannelInitLike) => RTCDataChannelLike;
  close: () => void;
}

export interface RTCPeerConnectionConstructor {
  new (config?: { iceServers?: RTCIceServerConfig[]; [key: string]: unknown }): RTCPeerConnectionLike;
}

export interface RTCSessionDescriptionConstructor {
  new (init?: { type?: string; sdp?: string }): unknown;
}

export interface RTCIceCandidateConstructor {
  new (init?: { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null }): unknown;
}

export interface TransportPlatformAdapter {
  RTCPeerConnection?: RTCPeerConnectionConstructor;
  RTCSessionDescription?: RTCSessionDescriptionConstructor;
  RTCIceCandidate?: RTCIceCandidateConstructor;
  WebSocket?: WebSocketConstructor;
  /** Optional hook notified when the host network returns online (e.g., browser `online` event). */
  onOnline?: (listener: () => void) => () => void;
}
