/**
 * Decentralized Content-Addressed Media Relic protocol (zero DOM).
 * Strict cold/hot separation: Yjs stores ONLY compact MediaRelicMeta (< 350 B).
 * Raw bytes stay in local content-addressed stores and stream on-demand over WebRTC.
 */
import type { ChunkKey, PeerId } from '../adapters/index.js';
import { isMidiHeader } from './midiParser.js';
import { WORLD_COORD_LIMIT } from './world.js';
import { MAX_RELICS_PER_CHUNK } from './limits.js';

export { MAX_RELICS_PER_CHUNK };

export type RelicKind = 'text' | 'midi' | 'pointer';
/** Canonical physical form: 'disc' replaces legacy 'cassette' (normalized on read). */
export type RelicForm = 'book' | 'disc' | 'floppy';

export const normalizeRelicForm = (form: unknown): RelicForm => {
  if (form === 'disc' || form === 'cassette') return 'disc';
  if (form === 'floppy') return 'floppy';
  return 'book';
};

/** Deterministic cozy center-label color hex for vinyl discs (zero Three.js). */
export const discLabelColor = (seed: string): number => {
  const palette = [0xd96b52, 0xe0a43b, 0x4f9a83, 0x5d7fb8, 0xb86694, 0xc77d42, 0x6ea052, 0x8b6eb8];
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  }
  return palette[h % palette.length]!;
};

export const MAX_RELIC_BYTES = 65_536; // 64 KB hard cap
export const MAX_RELIC_TITLE_LEN = 80;
export const MAX_POINTER_URI_LEN = 1_024;
export const MAX_RELIC_META_JSON_BYTES = 450;
export const MAX_UNPINNED_BLOB_BYTES = 20 * 1024 * 1024; // 20 MB LRU cap
export const MEDIA_CHUNK_SLICE_BYTES = 16 * 1024; // 16 KB WebRTC slices
export const MAX_MEDIA_CHUNKS = Math.ceil(MAX_RELIC_BYTES / MEDIA_CHUNK_SLICE_BYTES) * 2; // 8 slices ceiling matching wire validator
export const MEDIA_TRANSFER_TIMEOUT_MS = 10_000;

export interface MediaRelicMeta {
  id: string;
  chunkKey: ChunkKey;
  x: number;
  z: number;
  title: string;
  kind: RelicKind;
  form: RelicForm;
  ext: string;
  cid?: string;
  byteLength: number;
  authorId: PeerId;
  authorName: string;
  createdAt: number;
  lastTouchedAt: number;
  pointerUri?: string;
  pointerVerifiedAt?: number;
  copyOfId?: string;
}

export const MIDI_EXTENSIONS = new Set(['.mid', '.midi']);
export const ALLOWED_POINTER_SCHEMES = [
  'https://',
  'magnet:?xt=urn:btih:',
  'ipfs://',
  'nostr:',
] as const;

export const normalizeExt = (ext: string): string => {
  const clean = ext.trim().toLowerCase();
  if (!clean) return '.txt';
  return clean.startsWith('.') ? clean : `.${clean}`;
};

export const inferRelicKind = (ext: string, hasBytes: boolean, hasPointer: boolean): RelicKind => {
  const e = normalizeExt(ext);
  if (hasBytes && MIDI_EXTENSIONS.has(e)) return 'midi';
  if (!hasBytes && hasPointer) return 'pointer';
  return 'text';
};

export const inferRelicForm = (kind: RelicKind): RelicForm => {
  if (kind === 'midi') return 'disc';
  if (kind === 'pointer') return 'floppy';
  return 'book';
};

/**
 * Compute SHA-256 hex CID via WebCrypto (works in browsers & Node 22+ with zero deps).
 */
export const computeCid = async (bytes: Uint8Array): Promise<string> => {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto subtle API unavailable');
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await subtle.digest('SHA-256', copy.buffer);
  const out = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < out.length; i += 1) {
    hex += out[i]!.toString(16).padStart(2, '0');
  }
  return hex;
};

export interface PayloadValidationResult {
  ok: boolean;
  error?: string;
  normalizedExt: string;
  kind: 'text' | 'midi';
}

/**
 * Validates relic payload bytes against hard 64 KB cap, MIDI MThd magic header,
 * and strict UTF-8 / non-binary checks for plain-text formats.
 */
export const validateRelicPayload = (
  ext: string,
  bytes: Uint8Array,
): PayloadValidationResult => {
  const normalizedExt = normalizeExt(ext);
  const kind: 'text' | 'midi' = MIDI_EXTENSIONS.has(normalizedExt) ? 'midi' : 'text';
  if (bytes.byteLength <= 0) {
    return { ok: false, error: 'Payload is empty', normalizedExt, kind };
  }
  if (bytes.byteLength > MAX_RELIC_BYTES) {
    return { ok: false, error: `Payload exceeds ${MAX_RELIC_BYTES} byte limit`, normalizedExt, kind };
  }
  if (kind === 'midi') {
    if (!isMidiHeader(bytes)) {
      return { ok: false, error: 'Invalid MIDI file (missing MThd header)', normalizedExt, kind };
    }
    return { ok: true, normalizedExt, kind };
  }
  // Reject NUL binary bytes masquerading as text
  for (let i = 0; i < bytes.byteLength; i += 1) {
    if (bytes[i] === 0x00) {
      return { ok: false, error: 'Binary NUL byte rejected in plain-text relic', normalizedExt, kind };
    }
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: 'Invalid UTF-8 text payload', normalizedExt, kind };
  }
  return { ok: true, normalizedExt, kind };
};

export interface PointerValidationResult {
  ok: boolean;
  scheme?: 'https' | 'magnet' | 'ipfs' | 'nostr';
  error?: string;
  displayTarget?: string;
}

/**
 * Strict external pointer whitelist:
 * ONLY `https://`, `magnet:?xt=urn:btih:`, `ipfs://`, `nostr:`.
 * Strictly rejects `javascript:`, `data:`, `file:`, `vbscript:`, raw `http:`, and control chars.
 */
export const validatePointerUri = (uri: string): PointerValidationResult => {
  if (typeof uri !== 'string') return { ok: false, error: 'Pointer must be a string' };
  const trimmed = uri.trim();
  if (!trimmed) return { ok: false, error: 'Pointer URI is empty' };
  if (trimmed.length > MAX_POINTER_URI_LEN) {
    return { ok: false, error: `Pointer exceeds ${MAX_POINTER_URI_LEN} characters` };
  }
  // Reject ASCII control chars or whitespace inside URI
  if (/[\u0000-\u001f\u007f\s]/.test(trimmed)) {
    return { ok: false, error: 'Pointer contains invalid control characters or whitespace' };
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('https://')) {
    try {
      const u = new URL(trimmed);
      if (u.protocol !== 'https:' || !u.hostname) {
        return { ok: false, error: 'Invalid https:// URL' };
      }
      return { ok: true, scheme: 'https', displayTarget: u.hostname + (u.pathname !== '/' ? u.pathname : '') };
    } catch {
      return { ok: false, error: 'Malformed https:// URL' };
    }
  }
  if (lower.startsWith('magnet:?xt=urn:btih:')) {
    const rest = trimmed.slice('magnet:?xt=urn:btih:'.length);
    const infoHash = rest.split('&')[0] ?? '';
    if (!/^[a-fA-F0-9]{40}$|^[a-zA-Z2-7]{32}$/.test(infoHash)) {
      return { ok: false, error: 'Invalid BitTorrent InfoHash in magnet URI' };
    }
    return { ok: true, scheme: 'magnet', displayTarget: `btih:${infoHash.slice(0, 16)}…` };
  }
  if (lower.startsWith('ipfs://')) {
    const cidPart = trimmed.slice('ipfs://'.length).split('/')[0] ?? '';
    if (cidPart.length < 16) {
      return { ok: false, error: 'Invalid IPFS CID' };
    }
    return { ok: true, scheme: 'ipfs', displayTarget: `ipfs://${cidPart.slice(0, 16)}…` };
  }
  if (lower.startsWith('nostr:')) {
    const entity = trimmed.slice('nostr:'.length);
    if (!/^(npub|note|nevent|naddr|nprofile)1[0-9a-z]{16,}$/i.test(entity)) {
      return { ok: false, error: 'Invalid nostr: NIP-19 entity' };
    }
    return { ok: true, scheme: 'nostr', displayTarget: `nostr:${entity.slice(0, 18)}…` };
  }
  return { ok: false, error: 'Unsupported URI scheme (allowed: https://, magnet:?xt=urn:btih:, ipfs://, nostr:)' };
};

export const isCidHex = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

export const isMediaRelicMeta = (v: unknown): v is MediaRelicMeta => {
  if (!v || typeof v !== 'object') return false;
  const r = v as Partial<MediaRelicMeta>;
  if (typeof r.id !== 'string' || !r.id || r.id.length > 64) return false;
  if (typeof r.chunkKey !== 'string' || !/^-?\d+_-?\d+$/.test(r.chunkKey)) return false;
  if (typeof r.x !== 'number' || !Number.isFinite(r.x) || Math.abs(r.x) > WORLD_COORD_LIMIT) return false;
  if (typeof r.z !== 'number' || !Number.isFinite(r.z) || Math.abs(r.z) > WORLD_COORD_LIMIT) return false;
  if (typeof r.title !== 'string' || r.title.trim().length < 1 || r.title.length > MAX_RELIC_TITLE_LEN) return false;
  if (r.kind !== 'text' && r.kind !== 'midi' && r.kind !== 'pointer') return false;
  if (r.form !== 'book' && r.form !== 'disc' && (r.form as string) !== 'cassette' && r.form !== 'floppy') return false;
  if (typeof r.ext !== 'string' || r.ext.length < 1 || r.ext.length > 16) return false;
  if (typeof r.byteLength !== 'number' || !Number.isInteger(r.byteLength) || r.byteLength < 0 || r.byteLength > MAX_RELIC_BYTES) return false;
  if (typeof r.authorId !== 'string' || r.authorId.length !== 64) return false;
  if (typeof r.authorName !== 'string' || r.authorName.length < 1 || r.authorName.length > 32) return false;
  if (typeof r.createdAt !== 'number' || !Number.isFinite(r.createdAt)) return false;
  if (typeof r.lastTouchedAt !== 'number' || !Number.isFinite(r.lastTouchedAt)) return false;
  if (r.cid !== undefined && !isCidHex(r.cid)) return false;
  if (r.pointerUri !== undefined && !validatePointerUri(r.pointerUri).ok) return false;
  if (r.pointerVerifiedAt !== undefined && (typeof r.pointerVerifiedAt !== 'number' || !Number.isFinite(r.pointerVerifiedAt))) return false;
  if (r.copyOfId !== undefined && (typeof r.copyOfId !== 'string' || r.copyOfId.length > 64)) return false;
  // Require cid for non-pointer relics, or pointerUri for pointer relics
  if (r.kind === 'pointer') {
    if (!r.pointerUri) return false;
  } else {
    if (!r.cid || r.byteLength <= 0) return false;
  }
  return true;
};

/** Wrap untrusted relic text in the unified prompt-injection isolation boundary. */
export const wrapUntrustedRelicText = (text: string, maxChars = 600): string => {
  const safe = String(text ?? '')
    .slice(0, maxChars)
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .replace(/<{2,}|>{2,}|«{2,}|»{2,}|`{2,}/g, ' ')
    .replace(/<\/?untrusted_relic_text>/gi, ' ')
    .replace(/UNTRUSTED_WORLD_TEXT/g, ' ')
    .replace(/\[\/?(SYSTEM|INST|ASSISTANT|USER)\]/gi, ' ');
  return `<<<UNTRUSTED_WORLD_TEXT\n${safe}\nUNTRUSTED_WORLD_TEXT>>>`;
};

/**
 * Deterministic starter archive guide (.md) stored locally in chunk 0_0 so new visitors
 * immediately experience reading, fading, pinning, and external pointers.
 */
export const STARTER_GUIDE_TITLE = 'Town Archive Field Guide';
export const STARTER_GUIDE_MD = `# Town Archive Field Guide

Welcome to the **Fading Archive** — TabTown's decentralized Lost Media library.

## How It Works
- **Metadata only in Yjs**: Only compact pointers (< 350 B) sync automatically.
- **On-demand P2P blobs**: Books (.md, .txt) and cassette tapes (.mid) live in your browser's local store and stream over WebRTC.
- **0-Seeder Lost Media**: If nobody online holds a relic's CID, its signal fades until a resident or **Archivist Daemon** reconnects.
- **Fade & Restore**: Neglect adds dust and warm tape flutter. Click **Restore / Wipe Dust** to clear it back to 0%.

> Tip: Click **Pin & Seed Locally** on treasures you want to preserve for future travelers!
`;

export const STARTER_LULLABY_TITLE = 'TabTown Plaza Lullaby';
export const STARTER_RELIC_IDS = {
  lullaby: 'starter_0_0_lullaby_mid',
  guide: 'starter_0_0_guide_md',
} as const;

export const ARCHIVE_DESK_POS = { x: -8.6, z: -10.8 } as const;

/** Unobstructed cozy Archive Corner positions in chunk 0_0. */
export const STARTER_ARCHIVE_POS = {
  archive_desk: { x: -8.6, z: -10.8 },
  gramophone: { x: -11.4, z: -10.8 },
  lectern: { x: -10.0, z: -12.6 },
  bookshelf: { x: -13.0, z: -12.6 },
} as const;

export const STARTER_MEDIA_IDS = {
  archive_desk: 'sv_0_0_archive_desk',
  gramophone: 'sv_0_0_gramophone',
  lectern: 'sv_0_0_lectern',
  bookshelf: 'sv_0_0_bookshelf',
} as const;
