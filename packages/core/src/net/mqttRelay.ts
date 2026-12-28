import { toUint8Array } from './binary.js';
import { createReconnectingSocket, createTopicRegistry, type RelayClient } from './relaySocket.js';
import type { TransportPlatformAdapter } from './types.js';

/**
 * Minimal MQTT 3.1.1 over WebSocket relay (QoS 0 pub/sub only), zero external client dependency.
 */
const KEEPALIVE_S = 50;
const PING_MS = 25_000;
const TOPIC_PREFIX = 'tabtown/';
const MAX_PACKET_BYTES = 256 * 1024;
const MAX_REMAINING_LENGTH_BYTES = 4;

const PACKET = { connack: 2, publish: 3, suback: 9 } as const;
const PINGREQ = new Uint8Array([0xc0, 0]);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const concat = (...parts: (Uint8Array | readonly number[])[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};
const u16 = (n: number): number[] => [n >> 8, n & 0xff];
const text = (value: string): Uint8Array => {
  const bytes = encoder.encode(value);
  return concat(u16(bytes.length), bytes);
};
const remainingLength = (length: number): number[] =>
  length < 128 ? [length] : [(length % 128) | 0x80, ...remainingLength(Math.floor(length / 128))];
const packet = (header: number, ...body: (Uint8Array | readonly number[])[]): Uint8Array<ArrayBuffer> => {
  const payload = concat(...body);
  return concat([header], remainingLength(payload.length), payload);
};

const CLEAN_SESSION = 0x02;
export const mqttPackets = {
  connect: (clientId: string) => packet(0x10, text('MQTT'), [4, CLEAN_SESSION], u16(KEEPALIVE_S), text(clientId)),
  subscribe: (id: number, topics: readonly string[]) => packet(0x82, u16(id), ...topics.flatMap((t) => [text(t), [0]])),
  unsubscribe: (id: number, topic: string) => packet(0xa2, u16(id), text(topic)),
  publish: (topic: string, content: string) => packet(0x30, text(topic), encoder.encode(content)),
};

interface Packet {
  type: number;
  flags: number;
  body: Uint8Array;
}

/** Buffers arbitrary WebSocket frame boundaries and emits complete MQTT packets. */
export const createPacketReader = () => {
  let buffer: Uint8Array = new Uint8Array(0);
  const next = (): Packet | null => {
    let length = 0;
    let index = 1;
    for (; ; index += 1) {
      if (index > MAX_REMAINING_LENGTH_BYTES) throw new Error('MQTT 报文长度无效');
      const byte = buffer[index];
      if (byte === undefined) return null;
      length += (byte & 0x7f) * 128 ** (index - 1);
      if (!(byte & 0x80)) break;
    }
    if (length > MAX_PACKET_BYTES) throw new Error('MQTT 报文过大');
    const start = index + 1;
    if (buffer.length < start + length) return null;
    const head = buffer[0]!;
    const body = buffer.slice(start, start + length);
    buffer = buffer.slice(start + length);
    return { type: head >> 4, flags: head & 0x0f, body };
  };
  return {
    push: (chunk: Uint8Array): Packet[] => {
      buffer = concat(buffer, chunk);
      const packets: Packet[] = [];
      for (let p = next(); p; p = next()) packets.push(p);
      return packets;
    },
    reset: () => {
      buffer = new Uint8Array(0);
    },
  };
};

const readPublish = ({ flags, body }: Packet): { topic: string; content: string } | null => {
  if (body.length < 2) return null;
  const topicEnd = 2 + ((body[0]! << 8) | body[1]!);
  const hasPacketId = (flags & 0x06) !== 0;
  if (topicEnd > body.length) return null;
  return {
    topic: decoder.decode(body.subarray(2, topicEnd)),
    content: decoder.decode(body.subarray(topicEnd + (hasPacketId ? 2 : 0))),
  };
};

export const createMqttRelay = (url: string, platform?: TransportPlatformAdapter): RelayClient => {
  const clientId = `tt${crypto.randomUUID().replaceAll('-', '').slice(0, 18)}`;
  const reader = createPacketReader();
  let packetId = 0;
  let isReady = false;
  const nextId = () => {
    packetId = (packetId % 0xffff) + 1;
    return packetId;
  };

  const registry = createTopicRegistry((topic, isActive) => {
    if (!isReady) return;
    const name = TOPIC_PREFIX + topic;
    socket.send(isActive ? mqttPackets.subscribe(nextId(), [name]) : mqttPackets.unsubscribe(nextId(), name));
  });

  const onConnack = (code: number | undefined) => {
    if (code !== 0) {
      console.warn(`[mqtt] ${url} 拒绝连接，代码 ${code}`);
      socket.close();
      return;
    }
    isReady = true;
    const topics = registry.topics().map((t) => TOPIC_PREFIX + t);
    if (topics.length) socket.send(mqttPackets.subscribe(nextId(), topics));
  };
  const onPacket = (p: Packet) => {
    if (p.type === PACKET.connack) return onConnack(p.body[1]);
    if (p.type !== PACKET.publish) return;
    const message = readPublish(p);
    if (message?.topic.startsWith(TOPIC_PREFIX)) registry.emit(message.topic.slice(TOPIC_PREFIX.length), message.content);
  };

  const socket = createReconnectingSocket(
    url,
    (data) => {
      if (typeof data === 'string') return;
      try {
        reader.push(toUint8Array(data)).forEach(onPacket);
      } catch (err) {
        console.warn(`[mqtt] ${url} 发来无法解析的数据，停用`, err);
        socket.close();
      }
    },
    () => {
      reader.reset();
      isReady = false;
      socket.send(mqttPackets.connect(clientId));
    },
    { protocol: 'mqtt', platform },
  );
  const isAlive = () => isReady && socket.isOpen();
  const ping = setInterval(() => {
    if (isAlive()) socket.send(PINGREQ);
  }, PING_MS);

  return {
    url,
    kind: 'mqtt',
    isAlive,
    subscribe: registry.subscribe,
    publish: (topic, content) => {
      if (isAlive()) socket.send(mqttPackets.publish(TOPIC_PREFIX + topic, content));
    },
    close: () => {
      clearInterval(ping);
      isReady = false;
      socket.close();
    },
  };
};
