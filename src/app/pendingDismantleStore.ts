/**
 * 撤销窗口里的拆除还没写进共享文档。关页面时 IndexedDB 可能来不及落盘，
 * 所以同步记一份到 localStorage，下次进镇时补做。
 */
export interface PendingDismantleNote {
  artifactId: string;
  at: number;
}

const MAX_NOTES = 32;
/** 隔太久就不补做了，免得拆掉后来又摆好的东西 */
export const PENDING_DISMANTLE_TTL_MS = 10 * 60_000;

const keyOf = (roomId: string | undefined, peerId: string): string => `tabtown:pending-dismantle:${roomId ?? 'main'}:${peerId}`;

const isNote = (value: unknown): value is PendingDismantleNote =>
  typeof value === 'object' && value !== null
  && typeof (value as PendingDismantleNote).artifactId === 'string'
  && Number.isFinite((value as PendingDismantleNote).at);

export const readPendingDismantles = (roomId: string | undefined, peerId: string, now = Date.now()): PendingDismantleNote[] => {
  try {
    const raw: unknown = JSON.parse(globalThis.localStorage?.getItem(keyOf(roomId, peerId)) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(isNote).filter((note) => now - note.at < PENDING_DISMANTLE_TTL_MS).slice(-MAX_NOTES);
  } catch {
    return [];
  }
};

export const writePendingDismantles = (roomId: string | undefined, peerId: string, notes: readonly PendingDismantleNote[]): void => {
  try {
    if (notes.length) globalThis.localStorage?.setItem(keyOf(roomId, peerId), JSON.stringify(notes.slice(-MAX_NOTES)));
    else globalThis.localStorage?.removeItem(keyOf(roomId, peerId));
  } catch {
    /* 隐私模式或空间已满：退回“刷新后东西可能还在”，不丢数据 */
  }
};

const RESUME_STEP_MS = 500;
const RESUME_GIVE_UP_MS = 20_000;

interface DismantleTown {
  roomId?: string | undefined;
  peerId: string;
  removeArtifact: (artifactId: string) => string | null;
}

/** 上次关页面时没来得及落盘的拆除，等物件加载出来后补做。返回停止函数。 */
export const resumePendingDismantles = (town: DismantleTown, visibleIds: () => ReadonlySet<string>): (() => void) => {
  let notes = readPendingDismantles(town.roomId, town.peerId);
  if (!notes.length) return () => undefined;
  const startedAt = Date.now();
  const timer = setInterval(() => {
    const visible = visibleIds();
    const isOver = Date.now() - startedAt > RESUME_GIVE_UP_MS;
    notes = isOver ? [] : notes.filter((note) => !visible.has(note.artifactId) || town.removeArtifact(note.artifactId) !== null);
    writePendingDismantles(town.roomId, town.peerId, notes);
    if (!notes.length) clearInterval(timer);
  }, RESUME_STEP_MS);
  return () => clearInterval(timer);
};
