import type { ChunkKey, PeerId, Vec3 } from '../adapters/index.js';

/**
 * Pure, IDB-free episodic memory retrieval math & SocialLedger shared by browser and daemon.
 * Hybrid score: `0.35 * Recency + 0.30 * Importance + 0.35 * BM25AndEntityOverlap`. Zero DOM / zero Node.
 */
export const MEMORY_CAPACITY = 1_000;
export const RECENCY_HALF_LIFE_H = 24;
export const BM25_K1 = 1.2;
export const BM25_B = 0.75;
export const SOCIAL_LIMIT = 200;

export interface CoreEpisode {
  id?: string;
  at: number;
  kind: string;
  who?: string;
  entities?: string[];
  tags?: string[];
  importance?: number;
  chunk?: ChunkKey;
  pos?: Vec3;
  text: string;
}

export interface SocialRecord {
  lastSeenAt: number;
  interactionCount: number;
  impressionSummary: string;
  fulfilledClaims: number;
  defaultedClaims: number;
}

export type SocialLedger = Record<PeerId, SocialRecord>;

export const DEFAULT_EPISODE_IMPORTANCE: Readonly<Record<string, number>> = {
  reflection: 8,
  distress: 8,
  summary: 6,
  answered: 7,
  posted: 6,
  direct_question: 6,
  summon: 5,
  built: 5,
  restored: 7,
  echoed: 4,
  said: 4,
  heard: 4,
  read: 3,
  blocked: 5,
};

const unique = (list: (string | undefined)[]): string[] => [...new Set(list.filter((v): v is string => !!v))];

/** Deterministic bilingual tokenizer: ASCII words + CJK unigram/bigrams. Zero external model deps. */
export const tokenize = (text: string): string[] => {
  const lower = text.toLowerCase();
  const ascii = lower.match(/[a-z0-9_]{2,}/g) ?? [];
  const hanRuns = lower.match(/[\u4e00-\u9fff]+/g) ?? [];
  const hanTokens: string[] = [];
  for (const run of hanRuns) {
    if (run.length === 1) hanTokens.push(run);
    else {
      for (let i = 0; i < run.length - 1; i += 1) hanTokens.push(run.slice(i, i + 2));
    }
  }
  return [...ascii, ...hanTokens];
};

export interface RecallQuery {
  text: string;
  nearbyPeerIds?: readonly PeerId[];
  chunk?: ChunkKey;
  pos?: Vec3;
  now?: number;
  limit?: number;
}

export interface ScoredMemory<T extends CoreEpisode = CoreEpisode> {
  episode: T;
  score: number;
}

export const retrieveMemories = <T extends CoreEpisode>(
  episodes: readonly T[],
  query: RecallQuery,
): ScoredMemory<T>[] => {
  const limit = query.limit ?? 6;
  if (!episodes.length || limit <= 0) return [];
  const now = query.now ?? Date.now();
  const qTokens = unique(tokenize(query.text));
  const entitySet = new Set(query.nearbyPeerIds ?? []);

  const docs = episodes.map((e) => {
    const tokens = tokenize(`${e.who ?? ''} ${e.text} ${(e.tags ?? []).join(' ')}`);
    const tf = new Map<string, number>();
    for (const tok of tokens) tf.set(tok, (tf.get(tok) ?? 0) + 1);
    return { e, tokens, tf, len: Math.max(1, tokens.length) };
  });
  const avgLen = docs.reduce((s, d) => s + d.len, 0) / docs.length;
  const df = new Map<string, number>();
  for (const tok of qTokens) {
    df.set(tok, docs.reduce((s, d) => s + Number(d.tf.has(tok)), 0));
  }
  const bm25Scores = docs.map((d) => {
    if (!qTokens.length) return 0;
    let sum = 0;
    for (const tok of qTokens) {
      const f = d.tf.get(tok) ?? 0;
      if (!f) continue;
      const docFreq = df.get(tok) ?? 0;
      const idf = Math.log(1 + (docs.length - docFreq + 0.5) / (docFreq + 0.5));
      sum += idf * ((f * (BM25_K1 + 1)) / (f + BM25_K1 * (1 - BM25_B + BM25_B * (d.len / avgLen))));
    }
    return sum;
  });
  const maxBm25 = Math.max(0.0001, ...bm25Scores);

  return docs
    .map((d, i) => {
      const ageH = Math.max(0, (now - d.e.at) / 3_600_000);
      const recency = Math.exp((-Math.LN2 * ageH) / RECENCY_HALF_LIFE_H);
      const importance = Math.min(1, Math.max(0.1, (d.e.importance ?? DEFAULT_EPISODE_IMPORTANCE[d.e.kind] ?? 3) / 10));
      const bm25Norm = qTokens.length ? (bm25Scores[i] ?? 0) / maxBm25 : 0;
      const entityHit = entitySet.size > 0 && (d.e.entities ?? []).some((id) => entitySet.has(id)) ? 1 : 0;
      const chunkHit = query.chunk && d.e.chunk === query.chunk ? 0.15 : 0;
      const relevance = Math.min(
        1,
        (qTokens.length && entitySet.size ? bm25Norm * 0.65 + entityHit * 0.35 : Math.max(bm25Norm, entityHit)) + chunkHit,
      );
      return { episode: d.e, score: 0.35 * recency + 0.30 * importance + 0.35 * relevance };
    })
    .sort((a, b) => b.score - a.score || b.episode.at - a.episode.at)
    .slice(0, limit);
};

export const touchSocialLedger = (
  ledger: SocialLedger,
  peerId: PeerId,
  patch: { at: number; note?: string; fulfilledDelta?: number; defaultedDelta?: number; bump?: boolean },
): SocialLedger => {
  const prev = ledger[peerId] ?? { lastSeenAt: 0, interactionCount: 0, impressionSummary: '', fulfilledClaims: 0, defaultedClaims: 0 };
  const next: SocialLedger = {
    ...ledger,
    [peerId]: {
      lastSeenAt: Math.max(prev.lastSeenAt, patch.at),
      interactionCount: prev.interactionCount + (patch.bump === false ? 0 : 1),
      impressionSummary: patch.note ? patch.note.slice(0, 120) : prev.impressionSummary,
      fulfilledClaims: Math.max(0, prev.fulfilledClaims + (patch.fulfilledDelta ?? 0)),
      defaultedClaims: Math.max(0, prev.defaultedClaims + (patch.defaultedDelta ?? 0)),
    },
  };
  const keys = Object.keys(next);
  if (keys.length <= SOCIAL_LIMIT) return next;
  const keep = keys.sort((a, b) => (next[b]?.lastSeenAt ?? 0) - (next[a]?.lastSeenAt ?? 0)).slice(0, SOCIAL_LIMIT);
  return Object.fromEntries(keep.map((k) => [k, next[k]!]));
};

/** Compact locale-neutral SocialLedger summary for headless daemon prompts (bounded for 4B context windows). */
export const formatSocialContextPlain = (
  ledger: SocialLedger,
  peerIds: readonly PeerId[],
  names: Readonly<Record<string, string>> = {},
  maxPeers = 4,
): string =>
  unique([...peerIds])
    .filter((id) => ledger[id])
    .slice(0, maxPeers)
    .map((id) => {
      const r = ledger[id]!;
      const label = (names[id] ?? id.slice(0, 8)).slice(0, 24);
      const trust = r.fulfilledClaims || r.defaultedClaims ? ` claims:+${r.fulfilledClaims}/-${r.defaultedClaims}` : '';
      const note = r.impressionSummary ? ` note:${r.impressionSummary.slice(0, 48)}` : '';
      return `${label}(x${r.interactionCount}${trust}${note})`;
    })
    .join('; ');
