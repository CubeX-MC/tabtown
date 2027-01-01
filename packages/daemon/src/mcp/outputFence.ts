import { fenceWorldText, isFencedWorldText } from 'tabtown-core';

const SAFE_KEY = /^[\w:.\-]{1,128}$/;
const MACHINE_VALUE = /^[\w:.\-+/=#|@~,]{1,256}$/;
const LONG_MACHINE_VALUE = /^[\w:.\-+/=#|@~,]{1,16384}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const WHITELIST_SUFFIX = /(?:Id|Ids|PeerId|PeerIds|Hash|Root|Hex|Kind)$/;

const BASE_WHITELIST = [
  'id', 'type', 'kind', 'tool', 'action', 'ui', 'status', 'error', 'code', 'retry', 'slot',
  'chunk', 'chunkKey', 'homeChunk', 'currentChunk', 'chunks', 'pose', 'anim', 'vitalState',
  'mode', 'schedulerMode', 'activationState', 'surface', 'terrainSurface', 'material',
  'accessRule', 'salienceTier', 'tier', 'stage', 'season', 'species', 'cropType', 'lockKind',
  'form', 'ext', 'cid', 'traits', 'tags', 'channel', 'category', 'reasonCode', 'preferredKind',
  'serviceKind', 'tag', 'signature', 'sig', 'timeLabel', 'arena', 'prefabId', 'propKind',
  'buildingKind', 'protocolVersion', 'runtime',
] as const;

const LONG_VALUE_FIELDS = new Set([
  'signature', 'sig', 'voteHash', 'commitHash', 'salt', 'secret', 'vector', 'update',
]);

/** Effective field whitelist, including base64/signature fields allowed up to 16384 chars. */
export const MCP_FIELD_WHITELIST: ReadonlySet<string> = new Set([...BASE_WHITELIST, ...LONG_VALUE_FIELDS]);
/** Field names that are safe only under a specific parent field. */
export const MCP_PARENT_FIELD_WHITELIST: ReadonlySet<string> = new Set(['vitals.state', 'lock.kind']);

const OMIT = Symbol('omit');

const isWhitelistedField = (fieldName: string, parentField: string): boolean => {
  if (MCP_FIELD_WHITELIST.has(fieldName)) return true;
  if (WHITELIST_SUFFIX.test(fieldName)) return true;
  return parentField.length > 0 && MCP_PARENT_FIELD_WHITELIST.has(`${parentField}.${fieldName}`);
};

const fenceString = (value: string, fieldName: string, parentField: string): string => {
  if (isFencedWorldText(value) || value.length === 0 || HEX64.test(value)) return value;
  const machine = LONG_VALUE_FIELDS.has(fieldName) ? LONG_MACHINE_VALUE : MACHINE_VALUE;
  if (isWhitelistedField(fieldName, parentField) && machine.test(value)) return value;
  return fenceWorldText(fieldName, value, 4000);
};

const defineOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
};

function fenceArray(value: readonly unknown[], fieldName: string, parentField: string): unknown[] {
  const out = new Array<unknown>(value.length);
  for (let index = 0; index < value.length; index += 1) {
    out[index] = fenceValue(value[index], fieldName, parentField, true);
  }
  return out;
}

function fenceObject(value: object, fieldName: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  Object.entries(value).forEach(([key, item], index) => {
    const safeKey = SAFE_KEY.test(key) ? key : `field_${index}`;
    const next = fenceValue(item, safeKey, fieldName, false);
    if (next !== OMIT) defineOwn(out, safeKey, next);
  });
  return out;
}

const fenceValue = (
  value: unknown,
  fieldName: string,
  parentField: string,
  inArray: boolean,
): unknown => {
  if (typeof value === 'string') return fenceString(value, fieldName, parentField);
  if (typeof value === 'undefined' || typeof value === 'function') return inArray ? null : OMIT;
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return fenceArray(value, fieldName, parentField);
  if (value instanceof Map || value instanceof Set) return {};
  return fenceObject(value, fieldName);
};

/**
 * Default-deny recursive fence for every MCP tool result and resource payload.
 * Returns a new value; arrays/objects are copied, and unsupported record shapes
 * follow JSON.stringify semantics so content text and structuredContent stay aligned.
 */
export const fenceMcpOutput = (value: unknown): unknown => {
  const fenced = fenceValue(value, '', '', false);
  return fenced === OMIT ? undefined : fenced;
};
