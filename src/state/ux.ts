import { t } from '../i18n';
import type { MicroGeometrySpec, MicroPart } from '../../packages/core/src/protocol/microGeometry';
import { isNearActiveMic } from '../../packages/core/src/protocol/smallvilleCatalog';
import type { PlacedProp, SemanticArtifact } from '../types/protocol';
import { PREFABS } from '../types/world';
import type { Collider } from '../world/layout';

export type TouchControlsPref = 'auto' | 'on' | 'off';

const RAW_ERROR_CODE = /^(?:[A-Z][A-Z0-9_]*|[a-z][a-z0-9_]*)$/;

/** P1-8：判断一段文本是否是裸命令错误码（如 `ON_COOLDOWN`、`too_far`），toast 永不直接展示这类文本。 */
export const isRawErrorCode = (text: string): boolean => RAW_ERROR_CODE.test(text);

/** Check whether keyboard focus currently lives in an editable control or inside an open dialog/modal. */
export const isInputFocused = (
  target: EventTarget | null,
  activeElement: EventTarget | null = typeof document !== 'undefined' ? document.activeElement : null,
  panel: string = 'none',
): boolean => {
  if (panel !== 'none' && panel !== 'debug') return true;
  const checkEl = (el: EventTarget | null): boolean => {
    if (!el || typeof el !== 'object') return false;
    const node = el as { tagName?: string; isContentEditable?: boolean; closest?: (sel: string) => unknown };
    if (node.isContentEditable) return true;
    const tag = node.tagName?.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (typeof node.closest === 'function' && node.closest('dialog[open], [role="dialog"], [aria-modal="true"]')) return true;
    return false;
  };
  return checkEl(target) || checkEl(activeElement);
};

/** Rotate a Layer-2 MicroGeometrySpec around the vertical Y axis so placed Smallville objects persist exact facing. */
export const rotateMicroSpecY = (spec: MicroGeometrySpec, rotY: number): MicroGeometrySpec => {
  const norm = ((rotY % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  if (norm < 1e-4 || Math.abs(norm - Math.PI * 2) < 1e-4) return spec;
  const cos = Math.cos(norm);
  const sin = Math.sin(norm);
  const wrapRad = (a: number): number => {
    const r = ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    return Number(r.toFixed(3));
  };
  const clampPos = (v: number, lim: number): number => Number(Math.max(-lim, Math.min(lim, v)).toFixed(3));
  const parts: MicroPart[] = spec.parts.map((p) => {
    const [x, y, z] = p.pos;
    const rx = x * cos + z * sin;
    const rz = -x * sin + z * cos;
    return {
      ...p,
      pos: [clampPos(rx, 0.75), y, clampPos(rz, 0.75)],
      rot: [p.rot[0], wrapRad(p.rot[1] + norm), p.rot[2]],
    };
  });
  return { version: spec.version, parts };
};

/** Step rotation angle by +45° (or custom step) and keep in [0, 2π). */
export const stepBuildRotation = (current: number, stepDeg = 45): number => {
  const step = (stepDeg * Math.PI) / 180;
  return (((current + step) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
};

/** Check whether a Smallville/micro sculpture ghost can be placed at (x, z) without colliding with buildings, fountain, or objects. */
export const checkCatalogPlacement = (
  x: number,
  z: number,
  props: readonly Pick<PlacedProp, 'prefabId' | 'pos'>[],
  artifacts: readonly Pick<SemanticArtifact, 'parentKind' | 'pos'>[],
  footprints: readonly Collider[] = [],
  center: { x: number; z: number } = { x: 0, z: 0 },
  radius = 0.65,
): { valid: boolean; reason: 'ok' | 'obstacle' | 'overlap' } => {
  const lx = x - center.x;
  const lz = z - center.z;
  for (const fp of footprints) {
    if (fp.type === 'circle') {
      if (Math.hypot(lx - fp.x, lz - fp.z) < fp.r + radius) return { valid: false, reason: 'obstacle' };
    } else if (Math.abs(lx - fp.x) < fp.hx + radius && Math.abs(lz - fp.z) < fp.hz + radius) {
      return { valid: false, reason: 'obstacle' };
    }
  }
  for (const prop of props) {
    if (Math.hypot(x - prop.pos.x, z - prop.pos.z) < PREFABS[prop.prefabId].radius + radius) {
      return { valid: false, reason: 'overlap' };
    }
  }
  for (const art of artifacts) {
    if (art.parentKind !== 'chunk_ground' || !art.pos) continue;
    if (Math.hypot(x - art.pos.x, z - art.pos.z) < 1.05) {
      return { valid: false, reason: 'overlap' };
    }
  }
  return { valid: true, reason: 'ok' };
};

/** Sample a solid voxel's material id for the plot-builder eyedropper tool. */
export const sampleVoxelMaterial = (cells: Uint8Array, x: number, y: number, z: number): number | null => {
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return null;
  if (x < 0 || x >= 16 || y < 0 || y >= 16 || z < 0 || z >= 16) return null;
  const mat = cells[(y << 8) | (z << 4) | x] ?? 0;
  return mat > 0 && mat < 16 ? mat : null;
};

import { CHAT_PROXIMITY_RADIUS_M } from '../../packages/core/src/protocol/salience';
/** Determine chat broadcast scope based on proximity to an active `plaza_microphone`. */
export const chatScopeAt = (
  pos: { x: number; z: number },
  artifacts: readonly Pick<SemanticArtifact, 'catalogId' | 'pos' | 'stateText' | 'lastMutatedAt'>[],
  now = Date.now(),
): { channel: 'proximity' | 'chunk'; isMic: boolean; radiusM: number } => {
  const isMic = isNearActiveMic(pos, artifacts, undefined, now);
  return { channel: isMic ? 'chunk' : 'proximity', isMic, radiusM: CHAT_PROXIMITY_RADIUS_M };
};

/** Normalize virtual joystick drag vector with deadzone, clamped magnitude, and outer-rim sprint flag. */
export const normalizeJoystickVector = (
  dx: number,
  dy: number,
  radius = 46,
  deadzone = 0.12,
  sprintThreshold = 0.9,
): { x: number; y: number; knobX: number; knobY: number; magnitude: number; isSprinting: boolean } => {
  const r = Math.max(1, radius);
  const rawDist = Math.hypot(dx, dy);
  if (rawDist < 1e-6) return { x: 0, y: 0, knobX: 0, knobY: 0, magnitude: 0, isSprinting: false };
  const clamped = Math.min(rawDist, r);
  const normMag = clamped / r;
  if (normMag < deadzone) return { x: 0, y: 0, knobX: (dx / rawDist) * clamped, knobY: (dy / rawDist) * clamped, magnitude: 0, isSprinting: false };
  const rescaled = (normMag - deadzone) / (1 - deadzone);
  const ux = dx / rawDist;
  const uy = dy / rawDist;
  return {
    x: ux * rescaled,
    y: -uy * rescaled,
    knobX: ux * clamped,
    knobY: uy * clamped,
    magnitude: rescaled,
    isSprinting: normMag >= sprintThreshold,
  };
};

export interface AiStatusInput {
  engineState: 'idle' | 'loading' | 'ready' | 'error';
  engineTier: 0 | 1 | 2 | 3;
  hasBridge?: boolean;
  standInOn: boolean;
  sovereignOn: boolean;
  rentalOn: boolean;
  mcpConnectedCount?: number;
}

export interface AiStatusSummary {
  mode: 'off' | 'loading' | 'local' | 'bridge' | 'mcp' | 'error';
  activeRoles: number;
  tone: 'muted' | 'amber' | 'teal';
}

/** One-glance summary model for the top HUD AI status pill. */
export const aiStatusSummary = (input: AiStatusInput): AiStatusSummary => {
  const activeRoles = Number(input.standInOn) + Number(input.sovereignOn) + Number(input.rentalOn);
  // P1-15: a failed model load is an error state the player can act on, not "off".
  if (input.engineState === 'error') return { mode: 'error', activeRoles, tone: 'amber' };
  if (input.engineState === 'loading') return { mode: 'loading', activeRoles, tone: 'amber' };
  if (input.engineState === 'ready' && input.engineTier > 0) {
    return {
      mode: input.engineTier === 3 || input.hasBridge ? 'bridge' : 'local',
      activeRoles,
      tone: 'teal',
    };
  }
  if ((input.mcpConnectedCount ?? 0) > 0) return { mode: 'mcp', activeRoles, tone: 'teal' };
  return { mode: 'off', activeRoles, tone: 'muted' };
};

/** P1-15: clamp a 0..1 engine progress value to an integer percent for the HUD. */
export const engineProgressPercent = (progress: number | undefined): number => {
  const value = typeof progress === 'number' && Number.isFinite(progress) ? progress : 0;
  return Math.max(0, Math.min(100, Math.round(value * 100)));
};

export interface AiStatusLabelInput {
  mode: AiStatusSummary['mode'];
  activeRoles: number;
  enginePhase?: 'connect' | 'download' | 'compile' | 'ready' | 'error';
  engineProgress?: number;
}

/** Single source for the top-bar AI pill copy (download %, error retry hint, enabled roles). */
export const formatAiStatusLabel = (input: AiStatusLabelInput): string => {
  switch (input.mode) {
    case 'loading': {
      const pct = engineProgressPercent(input.engineProgress);
      if (input.enginePhase === 'download') return t('AI：下载 {0}%', pct);
      if (input.enginePhase === 'compile') return t('AI：编译模型 {0}%', pct);
      return t('AI：载入中…');
    }
    case 'local': return t('AI：本地 WebGPU · {0} 启用', input.activeRoles);
    case 'bridge': return t('AI：桥接 · {0} 启用', input.activeRoles);
    case 'mcp': return t('AI：MCP 已连接');
    case 'error': return t('AI：出错，点此重试');
    default: return t('AI：关闭（观察）');
  }
};

import { DEFAULT_ROOM_ID, normalizeRoomId } from '../../packages/core/src/net/relays';
/** Build copy-pasteable `npx tabtown-daemon` CLI command and MCP JSON config pre-filled with the active room. */
export const buildDaemonCommands = (roomId = DEFAULT_ROOM_ID, chunk = '0_0', mcpPort = 8765) => {
  const safeRoom = normalizeRoomId(roomId);
  const safeChunk = /^-?\d+_-?\d+$/.test(chunk) ? chunk : '0_0';
  const roomFlag = safeRoom === DEFAULT_ROOM_ID ? '' : ` --room ${safeRoom}`;
  const cli = `npx tabtown-daemon --identity ./citizen.key.json --chunks ${safeChunk}${roomFlag} --mcp-port ${mcpPort}`;
  const mcpConfig = JSON.stringify({
    mcpServers: {
      tabtown: {
        command: 'npx',
        args: ['tabtown-daemon', '--identity', './citizen.key.json', '--chunks', safeChunk, ...(safeRoom === DEFAULT_ROOM_ID ? [] : ['--room', safeRoom])],
      },
    },
  }, null, 2);
  return { cli, mcpConfig, room: safeRoom, chunk: safeChunk };
};

/** Read active room id from URL search string (`?room=...`). */
export const roomIdFromSearch = (search = typeof window !== 'undefined' ? window.location.search : ''): string => {
  try {
    return normalizeRoomId(new URLSearchParams(search).get('room') ?? undefined);
  } catch {
    return DEFAULT_ROOM_ID;
  }
};

/** Persist touch-controls visibility preference (`auto` | `on` | `off`). */
const TOUCH_PREF_KEY = 'tabtown-touch-controls';
export const loadTouchPref = (): TouchControlsPref => {
  try {
    const val = localStorage.getItem(TOUCH_PREF_KEY);
    if (val === 'on' || val === 'off' || val === 'auto') return val;
  } catch { /* ignore storage errors */ }
  return 'auto';
};
export const saveTouchPref = (pref: TouchControlsPref): void => {
  try { localStorage.setItem(TOUCH_PREF_KEY, pref); } catch { /* ignore storage errors */ }
};

/** Cycle hotbar slot index cleanly in [0, capacity). */
export const cycleHotbarSlot = (current: number, delta: number, capacity = 8): number => {
  const cap = Math.max(1, capacity);
  const step = delta === 0 ? 0 : delta > 0 ? 1 : -1;
  return (current + step + cap) % cap;
};

/** Quick chat emote presets shared between desktop and mobile chips (localized via t()). */
export const QUICK_CHAT_CHIPS = [
  { id: 'wave', emoji: '👋', label: () => t('挥手'), text: () => t('大家好！👋'), anim: 'wave' },
  { id: 'coffee', emoji: '☕', label: () => t('喝咖啡吗？'), text: () => t('要不要一起喝杯咖啡？☕'), anim: 'talk' },
  { id: 'agree', emoji: '👍', label: () => t('赞成'), text: () => t('我赞成这个主意！👍'), anim: 'clap' },
  { id: 'nice', emoji: '✨', label: () => t('做得好'), text: () => t('这里布置得真好看！✨'), anim: 'clap' },
] as const;
