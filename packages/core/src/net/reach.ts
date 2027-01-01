/**
 * Pure ICE candidate reachability classification shared by browsers and daemons.
 */
export type Reach = 'unknown' | 'open' | 'local' | 'hidden';
export type Trouble = 'none' | 'hidden' | 'local' | 'peer';
export type DiagnosticHintCode = 'none' | 'no_signaling' | 'blocked_webrtc' | 'strict_nat' | 'peer_failed';

/** P1-14：超过 8 秒仍无任何信令/直连时，状态卡切到“暂时连不上，正在单机游玩，重试中”。 */
export const RELAY_CONNECT_TIMEOUT_MS = 8_000;
export type ConnectionNoticeState = 'connecting' | 'connected' | 'timeout' | 'offline';

export const connectionNotice = (input: {
  hasSignal: boolean;
  waitedMs: number;
  online: boolean;
}): ConnectionNoticeState => {
  if (!input.online) return 'offline';
  if (input.hasSignal) return 'connected';
  return input.waitedMs >= RELAY_CONNECT_TIMEOUT_MS ? 'timeout' : 'connecting';
};

export interface RelayCountSummary {
  alive: number;
  total: number;
}

export interface ConnectionDiagnosticSummary {
  mqtt: RelayCountSummary;
  nostr: RelayCountSummary;
  torrent: RelayCountSummary;
  totalAlive: number;
  totalRelays: number;
  directPeers: number;
  reach: Reach;
  level: 'ok' | 'warn' | 'error';
  hintCode: DiagnosticHintCode;
}

export const classifyCandidates = (types: readonly (string | null)[]): Reach => {
  if (types.some((t) => t === 'srflx' || t === 'prflx' || t === 'relay')) return 'open';
  return types.length ? 'local' : 'hidden';
};

export const diagnose = (reach: Reach, isStuck: boolean, directPeers: number): Trouble => {
  if (directPeers > 0) return 'none';
  if (reach === 'hidden') return 'hidden';
  if (!isStuck) return 'none';
  return reach === 'local' ? 'local' : 'peer';
};

export const summarizeConnectionDiagnostics = (stats: {
  relays: ReadonlyArray<{ kind: 'nostr' | 'torrent' | 'mqtt'; alive: boolean }>;
  directPeers: number;
  trouble: Trouble;
  reach?: Reach;
}): ConnectionDiagnosticSummary => {
  const count = (kind: 'nostr' | 'torrent' | 'mqtt'): RelayCountSummary => {
    const items = stats.relays.filter((r) => r.kind === kind);
    return { alive: items.filter((r) => r.alive).length, total: items.length };
  };
  const mqtt = count('mqtt');
  const nostr = count('nostr');
  const torrent = count('torrent');
  const totalAlive = mqtt.alive + nostr.alive + torrent.alive;
  const totalRelays = mqtt.total + nostr.total + torrent.total;
  const reach: Reach = stats.reach ?? (stats.trouble === 'hidden' ? 'hidden' : stats.trouble === 'local' ? 'local' : 'unknown');

  let level: 'ok' | 'warn' | 'error' = 'ok';
  let hintCode: DiagnosticHintCode = 'none';
  if (totalRelays > 0 && totalAlive === 0) {
    level = 'error';
    hintCode = 'no_signaling';
  } else if (stats.directPeers > 0) {
    level = 'ok';
    hintCode = 'none';
  } else if (reach === 'hidden' || stats.trouble === 'hidden') {
    level = 'error';
    hintCode = 'blocked_webrtc';
  } else if (reach === 'local' || stats.trouble === 'local') {
    level = 'warn';
    hintCode = 'strict_nat';
  } else if (stats.trouble === 'peer') {
    level = 'warn';
    hintCode = 'peer_failed';
  }

  return { mqtt, nostr, torrent, totalAlive, totalRelays, directPeers: stats.directPeers, reach, level, hintCode };
};
