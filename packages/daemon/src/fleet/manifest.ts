import { access, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { DEFAULT_ROOM_ID, normalizeRoomId, type ChunkKey } from 'tabtown-core';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { BudgetConfig } from '../sandbox/budgetGate.js';

export const DEFAULT_STATE_DIR = '.tabtown';
export const DEFAULT_MANIFEST_FILES = ['tabtown.yaml', 'tabtown.yml', 'tabtown.json'] as const;
export const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434/v1';

const CITIZEN_ID_RE = /^[a-zA-Z0-9_-]{1,40}$/;
const ROOM_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const CHUNK_RE = /^-?\d+_-?\d+$/;

export type LlmProvider = 'ollama' | 'openai-compatible';
export type TransportMode = 'webrtc' | 'relay';
export type CitizenBrainKind = 'standard';

export interface FleetLlmConfig {
  provider: LlmProvider;
  baseUrl: string;
  model: string;
  apiKeyEnv?: string;
  maxConcurrent: number;
  timeoutSec: number;
}

export interface FleetRelaysConfig {
  nostr?: string[];
  mqtt?: string[];
  torrent?: string[];
  relay?: string;
}

export interface CitizenRentalManifest {
  scope: 'local' | 'global';
  pricing: 'charity' | 'barter' | 'claim';
  maxTicksPerHour: number;
}

export interface CitizenManifest {
  id: string;
  name: string;
  persona: string;
  chunks: ChunkKey[];
  intervalSec: number;
  lighthouse: boolean;
  mcpPort?: number;
  budget?: Partial<BudgetConfig>;
  rental?: CitizenRentalManifest;
  archiveDir?: string;
  autonomy: boolean;
  brain?: CitizenBrainKind;
}

export interface FleetManifest {
  version: 1;
  room: string;
  transport: TransportMode;
  chunks: ChunkKey[];
  stateDir: string;
  llm?: FleetLlmConfig;
  relays?: FleetRelaysConfig;
  iceServers?: string;
  citizens: CitizenManifest[];
}

export interface CitizenPreset {
  id: string;
  name: string;
  persona: string;
  intervalSec: number;
}

export const CITIZEN_PRESETS: readonly CitizenPreset[] = [
  {
    id: 'archivist',
    name: '林馆长',
    persona: '温和细致的档案管理员，喜欢整理书架、修复旧物、观察广场并向路人介绍小镇历史。',
    intervalSec: 18,
  },
  {
    id: 'baker',
    name: '阿麦',
    persona: '热情的乡镇面包师，爱种浆果与小麦，乐于用食物招呼朋友和照顾农田。',
    intervalSec: 20,
  },
  {
    id: 'gardener',
    name: '小满',
    persona: '安静观察自然的园丁，喜欢给作物浇水、听留声机音乐，偶尔分享今日天气与收获。',
    intervalSec: 22,
  },
];

export interface CitizenPaths {
  dir: string;
  identityFile: string;
  stateFile: string;
  budgetFile: string;
  archiveDir: string;
}

export const slugifyCitizenId = (name: string, fallback = 'citizen'): string => {
  const ascii = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  if (ascii && CITIZEN_ID_RE.test(ascii)) return ascii;
  let hash = 2166136261;
  for (let i = 0; i < name.length; i += 1) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${fallback}-${(hash >>> 0).toString(36).slice(0, 6)}`;
};

export const citizenPaths = (stateRoot: string, id: string): CitizenPaths => {
  if (!CITIZEN_ID_RE.test(id)) {
    throw new Error(`Invalid citizen id "${id}". Use 1-40 ASCII letters, digits, "-" or "_".`);
  }
  const dir = resolve(stateRoot, 'citizens', id);
  return {
    dir,
    identityFile: join(dir, 'citizen.key.json'),
    stateFile: join(dir, 'state.json'),
    budgetFile: join(dir, 'budget.json'),
    archiveDir: join(dir, 'archive'),
  };
};

export const findManifestPath = async (cwd: string = process.cwd(), explicit?: string): Promise<string | null> => {
  if (explicit) {
    const abs = resolve(cwd, explicit);
    try {
      await access(abs);
      return abs;
    } catch {
      return null;
    }
  }
  for (const name of DEFAULT_MANIFEST_FILES) {
    const candidate = resolve(cwd, name);
    try {
      await access(candidate);
      return candidate;
    } catch {
      /* keep searching */
    }
  }
  return null;
};

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

const parseChunks = (raw: unknown, fallback: ChunkKey[]): ChunkKey[] => {
  if (raw === undefined) return [...fallback];
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('Manifest field "chunks" must be a non-empty array like ["0_0"].');
  }
  return raw.map((c) => {
    const s = String(c).trim();
    if (!CHUNK_RE.test(s)) throw new Error(`Invalid chunk key "${s}" in manifest (expected e.g. "0_0").`);
    return s as ChunkKey;
  });
};

const parseLlm = (raw: unknown): FleetLlmConfig | undefined => {
  if (raw === undefined || raw === null) return undefined;
  if (!isRecord(raw)) throw new Error('Manifest field "llm" must be an object.');
  const provider = (raw.provider ?? 'ollama') as LlmProvider;
  if (provider !== 'ollama' && provider !== 'openai-compatible') {
    throw new Error(`Invalid llm.provider "${String(provider)}" (expected "ollama" | "openai-compatible").`);
  }
  const baseUrl = String(raw.baseUrl ?? DEFAULT_OLLAMA_BASE_URL).trim().replace(/\/+$/, '');
  try {
    const u = new URL(baseUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad protocol');
  } catch {
    throw new Error(`Invalid llm.baseUrl "${baseUrl}" (expected http:// or https:// URL).`);
  }
  const model = String(raw.model ?? '').trim();
  if (!model) throw new Error('Manifest field "llm.model" is required (e.g. "qwen3.5:4b").');
  const maxConcurrent = raw.maxConcurrent === undefined ? 1 : Number(raw.maxConcurrent);
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 16) {
    throw new Error('Manifest field "llm.maxConcurrent" must be an integer between 1 and 16.');
  }
  const timeoutSec = raw.timeoutSec === undefined ? 90 : Number(raw.timeoutSec);
  if (!Number.isFinite(timeoutSec) || timeoutSec < 5 || timeoutSec > 600) {
    throw new Error('Manifest field "llm.timeoutSec" must be between 5 and 600 seconds.');
  }
  const apiKeyEnv = typeof raw.apiKeyEnv === 'string' && raw.apiKeyEnv.trim() ? raw.apiKeyEnv.trim() : undefined;
  return { provider, baseUrl, model, ...(apiKeyEnv ? { apiKeyEnv } : {}), maxConcurrent, timeoutSec };
};

export const validateManifest = (raw: unknown): FleetManifest => {
  if (!isRecord(raw)) throw new Error('Manifest must be a YAML/JSON object.');
  const version = raw.version === undefined ? 1 : Number(raw.version);
  if (version !== 1) throw new Error(`Unsupported manifest version "${String(raw.version)}" (expected 1).`);
  const rawRoom = raw.room === undefined ? DEFAULT_ROOM_ID : String(raw.room).trim();
  if (!ROOM_RE.test(rawRoom)) throw new Error(`Invalid room "${rawRoom}" (expected /^[a-zA-Z0-9_-]{1,64}$/).`);
  const room = normalizeRoomId(rawRoom);
  const transport = (raw.transport ?? 'webrtc') as TransportMode;
  if (transport !== 'webrtc' && transport !== 'relay') {
    throw new Error(`Invalid transport "${String(transport)}" (expected "webrtc" | "relay").`);
  }
  const stateDir = typeof raw.stateDir === 'string' && raw.stateDir.trim() ? raw.stateDir.trim() : DEFAULT_STATE_DIR;
  const chunks = parseChunks(raw.chunks, ['0_0']);
  const llm = parseLlm(raw.llm);

  let relays: FleetRelaysConfig | undefined;
  if (raw.relays !== undefined) {
    if (!isRecord(raw.relays)) throw new Error('Manifest field "relays" must be an object.');
    const strArr = (v: unknown) => (Array.isArray(v) ? v.map((s) => String(s).trim()).filter(Boolean) : undefined);
    relays = {
      ...(strArr(raw.relays.nostr) ? { nostr: strArr(raw.relays.nostr) } : {}),
      ...(strArr(raw.relays.mqtt) ? { mqtt: strArr(raw.relays.mqtt) } : {}),
      ...(strArr(raw.relays.torrent) ? { torrent: strArr(raw.relays.torrent) } : {}),
      ...(typeof raw.relays.relay === 'string' && raw.relays.relay.trim() ? { relay: raw.relays.relay.trim() } : {}),
    };
  }
  const iceServers = typeof raw.iceServers === 'string' && raw.iceServers.trim()
    ? raw.iceServers.trim()
    : Array.isArray(raw.iceServers)
      ? JSON.stringify(raw.iceServers)
      : undefined;

  if (!Array.isArray(raw.citizens) || raw.citizens.length === 0) {
    throw new Error('Manifest must define at least one entry in "citizens".');
  }
  const seenIds = new Set<string>();
  const seenPorts = new Set<number>();
  const citizens: CitizenManifest[] = raw.citizens.map((entry, idx) => {
    if (!isRecord(entry)) throw new Error(`citizens[${idx}] must be an object.`);
    const name = String(entry.name ?? '').trim();
    if (!name) throw new Error(`citizens[${idx}].name is required.`);
    const id = String(entry.id ?? slugifyCitizenId(name, `citizen-${idx + 1}`)).trim();
    if (!CITIZEN_ID_RE.test(id)) {
      throw new Error(`Invalid citizen id "${id}". Use 1-40 ASCII letters, digits, "-" or "_".`);
    }
    if (seenIds.has(id)) throw new Error(`Duplicate citizen id "${id}" in manifest.`);
    seenIds.add(id);

    const persona = String(entry.persona ?? '').trim();
    const intervalSec = entry.intervalSec === undefined ? 18 : Number(entry.intervalSec);
    if (!Number.isFinite(intervalSec) || intervalSec < 2 || intervalSec > 3600) {
      throw new Error(`citizens[${idx}].intervalSec must be between 2 and 3600.`);
    }
    const mcpPort = entry.mcpPort === undefined || entry.mcpPort === null ? undefined : Number(entry.mcpPort);
    if (mcpPort !== undefined) {
      if (!Number.isInteger(mcpPort) || mcpPort < 1 || mcpPort > 65535) {
        throw new Error(`citizens[${idx}].mcpPort must be an integer between 1 and 65535.`);
      }
      if (seenPorts.has(mcpPort)) throw new Error(`Duplicate mcpPort ${mcpPort} in manifest.`);
      seenPorts.add(mcpPort);
    }

    let rental: CitizenRentalManifest | undefined;
    if (entry.rental !== undefined) {
      if (!isRecord(entry.rental)) throw new Error(`citizens[${idx}].rental must be an object.`);
      const scope = (entry.rental.scope ?? 'local') as 'local' | 'global';
      const pricing = (entry.rental.pricing ?? 'charity') as 'charity' | 'barter' | 'claim';
      if (scope !== 'local' && scope !== 'global') throw new Error(`citizens[${idx}].rental.scope must be local | global.`);
      if (pricing !== 'charity' && pricing !== 'barter' && pricing !== 'claim') {
        throw new Error(`citizens[${idx}].rental.pricing must be charity | barter | claim.`);
      }
      const maxTicksPerHour = entry.rental.maxTicksPerHour === undefined ? 60 : Number(entry.rental.maxTicksPerHour);
      rental = { scope, pricing, maxTicksPerHour };
    }

    const autonomy = entry.autonomy === undefined ? Boolean(llm) : Boolean(entry.autonomy);
    let brain: CitizenBrainKind | undefined;
    if (entry.brain !== undefined) {
      if (entry.brain !== 'standard') {
        throw new Error(`Invalid citizens[${idx}].brain "${String(entry.brain)}" (expected "standard").`);
      }
      brain = entry.brain;
    }
    return {
      id,
      name: name.slice(0, 20),
      persona: persona.slice(0, 400),
      chunks: parseChunks(entry.chunks, chunks),
      intervalSec,
      lighthouse: Boolean(entry.lighthouse),
      ...(mcpPort !== undefined ? { mcpPort } : {}),
      ...(isRecord(entry.budget) ? { budget: entry.budget as Partial<BudgetConfig> } : {}),
      ...(rental ? { rental } : {}),
      ...(typeof entry.archiveDir === 'string' && entry.archiveDir.trim() ? { archiveDir: entry.archiveDir.trim() } : {}),
      autonomy,
      ...(brain ? { brain } : {}),
    };
  });

  return {
    version: 1,
    room,
    transport,
    chunks,
    stateDir,
    ...(llm ? { llm } : {}),
    ...(relays ? { relays } : {}),
    ...(iceServers ? { iceServers } : {}),
    citizens,
  };
};

export const loadManifest = async (filePath: string): Promise<FleetManifest> => {
  const abs = resolve(filePath);
  const text = await readFile(abs, 'utf8');
  const ext = extname(abs).toLowerCase();
  const raw: unknown = ext === '.json' ? JSON.parse(text) : parseYaml(text);
  return validateManifest(raw);
};

export const renderManifestYaml = (manifest: FleetManifest): string => {
  const clean = {
    version: manifest.version,
    room: manifest.room,
    transport: manifest.transport,
    chunks: manifest.chunks,
    stateDir: manifest.stateDir,
    ...(manifest.llm ? { llm: manifest.llm } : {}),
    ...(manifest.relays ? { relays: manifest.relays } : {}),
    citizens: manifest.citizens.map((c) => ({
      id: c.id,
      name: c.name,
      persona: c.persona,
      chunks: c.chunks,
      intervalSec: c.intervalSec,
      ...(c.lighthouse ? { lighthouse: true } : {}),
      ...(c.mcpPort ? { mcpPort: c.mcpPort } : {}),
      ...(c.rental ? { rental: c.rental } : {}),
      ...(c.budget ? { budget: c.budget } : {}),
      ...(c.brain ? { brain: c.brain } : {}),
    })),
  };
  return [
    '# TabTown fleet manifest — launch with: npx tabtown up',
    '# Citizen keys and state are stored under .tabtown/citizens/<id>/ (gitignored).',
    '# Never commit API keys; reference an env var name via llm.apiKeyEnv instead.',
    stringifyYaml(clean, { lineWidth: 100 }).trimEnd(),
    '',
  ].join('\n');
};

export const renderManifestJson = (manifest: FleetManifest): string =>
  `${JSON.stringify(manifest, null, 2)}\n`;

const GITIGNORE_ENTRIES = ['.tabtown/', '*.key.json'] as const;

export const ensureGitignore = async (dir: string, stateDir: string = DEFAULT_STATE_DIR): Promise<{ path: string; updated: boolean; added: string[] }> => {
  const path = resolve(dir, '.gitignore');
  const stateEntry = stateDir.replace(/^\.\/+/, '').replace(/\/+$/, '') + '/';
  const required = [...new Set([stateEntry, ...GITIGNORE_ENTRIES])];
  let existing = '';
  try {
    existing = await readFile(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  const lines = existing.split(/\r?\n/).map((l) => l.trim());
  const added = required.filter((entry) => !lines.includes(entry) && !lines.includes(entry.replace(/\/$/, '')));
  if (added.length === 0) return { path, updated: false, added: [] };
  const sep = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
  const header = lines.some((l) => l.includes('TabTown')) ? '' : '# TabTown citizen secrets & runtime state\n';
  await writeFile(path, `${existing}${sep}${existing.length ? '\n' : ''}${header}${added.join('\n')}\n`, 'utf8');
  return { path, updated: true, added };
};
