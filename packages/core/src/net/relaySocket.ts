// Reconnecting WebSocket and topic subscription registry with zero DOM dependency.
import type { TransportPlatformAdapter, WebSocketConstructor, WebSocketLike } from './types.js';

export type RelayKind = 'nostr' | 'torrent' | 'mqtt';
export type TopicHandler = (content: string) => void;

export interface RelayClient {
  readonly url: string;
  readonly kind: RelayKind;
  isAlive: () => boolean;
  subscribe: (topic: string, handler: TopicHandler) => () => void;
  publish: (topic: string, content: string) => void;
  close: () => void;
}

const WS_CONNECTING = 0;
const WS_OPEN = 1;
const MIN_RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;
const MAX_QUEUE = 32;

export type SocketData = string | Uint8Array<ArrayBuffer>;

export interface ReconnectingSocket {
  isOpen: () => boolean;
  /** Queues outgoing frames while disconnected and flushes on open. */
  send: (data: SocketData) => void;
  /** Permanently closes the socket without retrying. */
  close: () => void;
}

const resolveWebSocket = (platform?: TransportPlatformAdapter): WebSocketConstructor | undefined =>
  platform?.WebSocket ?? (globalThis as { WebSocket?: WebSocketConstructor }).WebSocket;

export const createReconnectingSocket = (
  url: string,
  onMessage: (data: string | ArrayBuffer) => void,
  onOpen: () => void,
  { protocol, platform }: { protocol?: string; platform?: TransportPlatformAdapter } = {},
): ReconnectingSocket => {
  let socket: WebSocketLike | null = null;
  let retryMs = MIN_RETRY_MS;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let queue: SocketData[] = [];

  const WsCtor = resolveWebSocket(platform);
  const openState = WsCtor?.OPEN ?? WS_OPEN;
  const connectingState = WsCtor?.CONNECTING ?? WS_CONNECTING;

  const isOpen = () => socket?.readyState === openState;

  const connect = () => {
    if (closed) return;
    if (!WsCtor) {
      console.warn(`[relay] WebSocket constructor unavailable for ${url}`);
      closed = true;
      return;
    }
    let current: WebSocketLike;
    try {
      current = protocol !== undefined ? new WsCtor(url, protocol) : new WsCtor(url);
      current.binaryType = 'arraybuffer';
    } catch (err) {
      console.warn(`[relay] 无法创建连接 ${url}`, err);
      closed = true;
      return;
    }
    socket = current;
    current.onopen = () => {
      retryMs = MIN_RETRY_MS;
      onOpen();
      const pending = queue;
      queue = [];
      pending.forEach((data) => current.send(data));
    };
    current.onmessage = (event) => {
      const data = event.data;
      if (typeof data === 'string' || data instanceof ArrayBuffer) {
        onMessage(data);
      } else if (ArrayBuffer.isView(data)) {
        const copy = new Uint8Array(data.byteLength);
        copy.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
        onMessage(copy.buffer);
      }
    };
    current.onerror = () => {
      // Suppress unhandled error events; onclose handles silent exponential backoff.
    };
    current.onclose = () => {
      if (closed) return;
      retryTimer = setTimeout(connect, retryMs * (0.5 + Math.random() / 2));
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    };
  };

  const reconnectNow = () => {
    if (closed || isOpen() || socket?.readyState === connectingState) return;
    clearTimeout(retryTimer);
    retryMs = MIN_RETRY_MS;
    connect();
  };
  const offOnline = platform?.onOnline?.(reconnectNow);

  connect();

  return {
    isOpen,
    send: (data) => {
      if (isOpen()) socket!.send(data);
      else if (!closed) queue = [...queue, data].slice(-MAX_QUEUE);
    },
    close: () => {
      closed = true;
      clearTimeout(retryTimer);
      offOnline?.();
      socket?.close();
    },
  };
};

/** Topic → handler set registry; invokes onChange on first subscribe and last unsubscribe. */
export const createTopicRegistry = (onChange: (topic: string, isActive: boolean) => void) => {
  const handlers = new Map<string, Set<TopicHandler>>();
  return {
    topics: () => [...handlers.keys()],
    emit: (topic: string, content: string) => handlers.get(topic)?.forEach((h) => h(content)),
    subscribe: (topic: string, handler: TopicHandler) => {
      const existing = handlers.get(topic);
      const set = existing ?? new Set<TopicHandler>();
      set.add(handler);
      if (!existing) {
        handlers.set(topic, set);
        onChange(topic, true);
      }
      return () => {
        if (!set.delete(handler) || set.size > 0 || handlers.get(topic) !== set) return;
        handlers.delete(topic);
        onChange(topic, false);
      };
    },
  };
};

export const parseJson = (data: unknown): unknown => {
  if (typeof data !== 'string') return null;
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
};
