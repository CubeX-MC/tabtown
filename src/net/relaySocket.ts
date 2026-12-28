// 带指数退避自动重连的 WebSocket，以及各类信令中介的统一抽象。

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

const MIN_RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;
const MAX_QUEUE = 32;

export type SocketData = string | Uint8Array<ArrayBuffer>;

export interface ReconnectingSocket {
  isOpen: () => boolean;
  /** 未连上时进入小队列，连上后补发 */
  send: (data: SocketData) => void;
  /** 中介明确拒绝服务时停用，不再重连骚扰对方 */
  close: () => void;
}

export const createReconnectingSocket = (
  url: string,
  onMessage: (data: string | ArrayBuffer) => void,
  onOpen: () => void,
  { protocol }: { protocol?: string } = {},
): ReconnectingSocket => {
  let socket: WebSocket | null = null;
  let retryMs = MIN_RETRY_MS;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let queue: SocketData[] = [];

  const isOpen = () => socket?.readyState === WebSocket.OPEN;

  const connect = () => {
    if (closed) return;
    let current: WebSocket;
    try {
      current = new WebSocket(url, protocol);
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
      if (typeof event.data === 'string' || event.data instanceof ArrayBuffer) onMessage(event.data);
    };
    current.onclose = () => {
      if (closed) return;
      retryTimer = setTimeout(connect, retryMs * (0.5 + Math.random() / 2));
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    };
  };

  const reconnectNow = () => {
    if (closed || isOpen() || socket?.readyState === WebSocket.CONNECTING) return;
    clearTimeout(retryTimer);
    retryMs = MIN_RETRY_MS;
    connect();
  };
  globalThis.addEventListener?.('online', reconnectNow);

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
      globalThis.removeEventListener?.('online', reconnectNow);
      socket?.close();
    },
  };
};

/** 主题 → 处理器集合；首个订阅与末个退订时回调，便于中介合并请求。 */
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
