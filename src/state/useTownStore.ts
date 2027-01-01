import type { RentalStats } from '../../packages/core/src/native/engine';
import type { ComputeRentalConfig, NativeSwarmHarness } from '../../packages/core/src/protocol/v2_2';
import { loadRental } from './rental';
import { loadFog, saveFog } from './fog';
import { loadCasting, type Casting } from './cast';
import type { BallotCommit, BallotPoll, BallotReveal } from '../../packages/core/src/protocol/commitReveal';
import type { ChunkCheckpoint } from '../../packages/core/src/protocol/checkpoint';
import { isRawErrorCode, loadTouchPref, type TouchControlsPref } from './ux';
import { t } from '../i18n';
import { loadCameraMode, nextCameraMode, saveCameraMode, viewPatchForCameraMode, type CameraMode, type LegacyViewMode } from './cameraMode';
import { create } from 'zustand';
import type { PlotView } from './voxelSync';
import type { Identity } from '../crypto/identity';
import type { ServeMode } from '../net/policy';
import type { NetworkStats } from '../net/transport';
import { EMPTY_TURING, type TuringState } from './turingScore';
import type { CradleInvite } from './cradleInvite';
import { EMPTY_EXCHANGE, type ExchangeView } from './exchangeView';
import type { HaulSession } from './haulSession';
import type { PostcardDelivery } from './postcardDelivery';
import { BACKPACK_SLOTS, emptyInventory, type ActorInventory } from '../../packages/core/src/protocol/items';
import { MAX_POISE, MAX_STAMINA } from '../../packages/core/src/protocol/conflict';
import type { ActorKind, AgentCard, BulletinNote, ChunkKey, CreditTag, GroundItemRecord, IncidentEvidence, MetabolicSnapshot, PeerId, PhysicalContainer, PlacedProp, PortalAnchor, PrefabId, SemanticArtifact, ThoughtTracePayload, Vec3, Weather, WorldLogEntry } from '../types/protocol';
import type { CropPlotRecord } from '../../packages/core/src/protocol/farming';
import type { AnimalRecord } from '../../packages/core/src/protocol/ecology';
import type { MediaRelicMeta } from '../../packages/core/src/protocol/mediaRelic';
import type { SemanticLandmark } from '../../packages/core/src/protocol/landmarks';
import { levelFor, loadQuality, saveQuality, type QualityChoice, type QualityLevel } from '../world/quality';
import { initialPerfRuntime, type PerfRuntime } from '../world/perfQuality';
import { loadControls, saveControls, type ControlScheme } from './controls';
import { BUILD_QUOTA } from '../types/world';

export type AgentTier = 0 | 1 | 2 | 3;
export type ViewMode = LegacyViewMode;
export type { CameraMode };

const PLANNER_KEY = 'tabtown-planner';
const loadPlannerEnabled = (): boolean => {
  try {
    return localStorage.getItem(PLANNER_KEY) !== '0';
  } catch {
    return true;
  }
};
const THOUGHTS_KEY = 'tabtown-thoughts-pm';
const loadThoughtsPerMinute = (): number => {
  try {
    const n = Number(localStorage.getItem(THOUGHTS_KEY));
    return Number.isFinite(n) && n >= 1 && n <= 12 ? Math.round(n) : 4;
  } catch {
    return 4;
  }
};
export interface MeshLayers {
  network: boolean;
  economy: boolean;
  trust: boolean;
  entropy: boolean;
}
export type InspectorTab = 'card' | 'mind' | 'relations' | 'claims';
export type Panel = 'none' | 'bulletin' | 'library' | 'settings' | 'portal' | 'landmark' | 'bell' | 'debug' | 'pixel' | 'turing' | 'notebox' | 'claims' | 'sign' | 'map';

/** 逐格、整面铺满、写标签 */
export type BuildBrush = 'single' | 'fill' | 'tag';
export type SettingsTab = 'view' | 'identity' | 'peers' | 'policy' | 'ai' | 'rental' | 'network';

export interface ChatEntry {
  id: string;
  /** 对应信封的序号，附议时用来指认这句话 */
  seq: number;
  actorId: string;
  targetActorId?: string;
  targetName?: string;
  peerId: PeerId;
  name: string;
  kind: ActorKind;
  text: string;
  channel: 'proximity' | 'chunk';
  at: number;
  isSelf: boolean;
  /** 我已附议 */
  isEchoed?: boolean;
  /** 经附议或钟楼升级为全区可见 */
  isAmplified?: boolean;
  /** 发言发生位置，用于人类前端 >32m 纯 AI 互聊折叠 */
  pos?: Vec3;
  /** 是否属于 AI 间的自主发言（供聊天面板折叠） */
  isAiChatter?: boolean;
}

export interface PeerRow {
  peerId: PeerId;
  name: string;
  chunk: ChunkKey;
  isMuted: boolean;
  isFlagged: boolean;
  isHidden: boolean;
  votes: number;
  eligible: number;
  score: number;
  isLighthouse: boolean;
  isTrusted: boolean;
  /** 用户手动信任 */
  isPinned: boolean;
  /** 因订阅的名单反对而隐藏 */
  isListed: boolean;
}

export interface TrustListRow {
  peerId: PeerId;
  name: string;
  count: number;
  /** 0 表示未订阅 */
  weight: number;
  /** 已收到过对方的名单 */
  isKnown: boolean;
}

export interface AgentRef {
  id: string;
  name: string;
}

export interface RitualHint {
  propId: string;
  name: string;
  present: number;
  required: number;
  progress: number;
}

export interface EngineStatus {
  tier: AgentTier;
  state: 'idle' | 'loading' | 'ready' | 'error';
  progress: number;
  message: string;
  /** P1-15: loading sub-phase so the HUD can show download % and keep 60fps while downloading. */
  phase?: 'connect' | 'download' | 'compile' | 'ready' | 'error';
}

export interface TownState {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  identity: Identity | null;
  chunk: ChunkKey;
  window: ChunkKey[];
  actorIds: string[];
  /** 角色 ID → 外观种子；对方更换形象时据此重建模型 */
  avatarSeeds: Record<string, number>;
  network: NetworkStats;
  isArbiter: boolean;
  arbiter: PeerId | null;
  weather: Weather;
  worldTime: number;
  chat: ChatEntry[];
  peers: PeerRow[];
  heatmap: { chunk: ChunkKey; online: number }[];
  props: PlacedProp[];
  notes: BulletinNote[];
  knowledge: BulletinNote[];
  worldLog: WorldLogEntry[];
  portals: PortalAnchor[];
  /** 视野内搭过方块的地块 */
  plots: Record<ChunkKey, PlotView>;
  /** 手上的建材 */
  blocks: number;
  engine: EngineStatus;
  rental: ComputeRentalConfig;
  rentalStats: RentalStats & { witnessed: number };
  natives: NativeSwarmHarness[];
  /** 邀请我一起唤生原住民；点了同意才签名 */
  cradleInvite: CradleInvite | null;
  /** 本地显卡模型正在生成：渲染降到 30 帧 */
  isInferring: boolean;
  standing: { score: number; isLighthouse: boolean; quota: number; used: number };
  /** 身边可直接对话的智能体，由近及远 */
  nearbyAgents: AgentRef[];
  isAfk: boolean;
  /** 刚收到、尚未合上的见闻明信片 */
  postcard: PostcardDelivery | null;
  /** 星光指引线的终点 */
  lead: Vec3 | null;
  nearby: 'bulletin' | 'library' | 'portal' | 'landmark' | 'gate' | 'bell' | 'ruin' | 'turing' | 'notebox' | 'seat' | 'sign' | 'artifact' | 'pickup' | 'gather' | 'container' | 'revive' | 'crop' | 'animal' | 'plant' | 'relic' | 'archive_desk' | 'haul' | null;
  /** nearby 为 landmark / gate / ruin 时对应的摆件或锚点 */
  nearbyId: string | null;
  /** 自己的公开发言可以匿名用作图灵摊位的题目；默认不同意，只在本次打开有效 */
  isQuizzable: boolean;
  /** 打开设置时停在哪一页 */
  settingsTab: SettingsTab;
  // UI 开关
  panel: Panel;
  /** 图灵迷雾：隐藏人类与智能体的标识，默认开启 */
  isTuring: boolean;
  turing: TuringState;
  /** 点开名片的角色 */
  inspectedId: string | null;
  /** 点了谁的气泡，聊天框据此填上称呼 */
  replyToName: string | null;
  inspectorTab: InspectorTab;
  /** 亲手铭记过的次数，仅本机统计 */
  guardCount: number;
  ritual: RitualHint | null;
  banner: { name: string; text: string } | null;
  /** 正处于 AI 噪音预算上限，本机托管的智能体只做动作 */
  isHushed: boolean;
  isMeshVisible: boolean;
  isBuilding: boolean;
  buildPrefab: PrefabId | 'remove' | 'nudge' | 'voxel';
  buildCategory: 'blocks' | 'objects' | 'sculpt';
  buildCatalogId: string | null;
  buildRotY: number;
  buildMicroName: string;
  buildMicroSpec: SemanticArtifact['microGeo'] | null;
  buildMicroPortable: boolean;
  /** 体素材质编号（0=拆除，见 VOXEL_PALETTE） */
  buildMaterial: number;
  buildBrush: BuildBrush;
  /** 方块标签的草稿 */
  buildTag: string;
  buildColor: string;
  buildLabel: string;
  buildLocked: boolean;
  useConsensus: boolean;
  isHosting: boolean;
  /** 接上的模型来扮演谁 */
  casting: Casting;
  /** 自愿为荒野区块保存备份 */
  isSeeding: boolean;
  /** 此刻同时在线的、使用同一身份的其他设备数 */
  ownDevices: number;
  isSelfSync: boolean;
  serveMode: ServeMode;
  isPublishingTrust: boolean;
  trustLists: TrustListRow[];
  /** 我对别人履约的评价 */
  credits: Record<PeerId, CreditTag>;
  exchange: ExchangeView;
  /** 本次会话可用的 TURN 服务器数 */
  turnServers: number;
  /** 用户选的画质；level 是当前实际使用的一档 */
  quality: { choice: QualityChoice; level: QualityLevel };
  /** 自适应性能降载状态（由 PerformanceGovernor 维护，叠加在 quality 档位之上） */
  perf: PerfRuntime;
  /** 点画面后锁定鼠标直接转视角（mc），或按住拖动转视角（drag） */
  controls: ControlScheme;
  /** 鼠标已锁定在画面里 */
  isLocked: boolean;
  isFirstPerson: boolean;
  viewMode: ViewMode;
  cameraMode: CameraMode;
  touchPref: TouchControlsPref;
  isChatSheetOpen: boolean;
  isCraftOpen: boolean;
  engineBackend: 'none' | 'local' | 'bridge';
  ballots: BallotPoll[];
  ballotCommits: BallotCommit[];
  ballotReveals: BallotReveal[];
  checkpoints: ChunkCheckpoint[];
  isChronicleOpen: boolean;
  tabLeaseMode: 'active' | 'conflict' | 'observer' | 'guest';
  sovereignPeerId: PeerId | null;
  sovereignKeyPeerId: PeerId | null;
  thoughtsPerMinute: number;
  plannerEnabled: boolean;
  meshLayers: MeshLayers;
  agentCards: Record<string, AgentCard>;
  thoughtTraces: Record<string, ThoughtTracePayload[]>;
  artifacts: SemanticArtifact[];
  landmarks: SemanticLandmark[];
  inspectedArtifactId: string | null;
  mediaStationId: string | null;
  stationModalId: string | null;
  containerModalId: string | null;
  activeHauls: HaulSession[];
  hiddenArtifactIds: string[];
  /** Unified removed set: destroyed/dismantled artifacts + locally hidden artifacts. */
  removedArtifactIds: string[];
  inventory: ActorInventory;
  groundItems: GroundItemRecord[];
  containers: PhysicalContainer[];
  incidents: IncidentEvidence[];
  crops: CropPlotRecord[];
  animals: AnimalRecord[];
  relics: MediaRelicMeta[];
  inspectedRelicId: string | null;
  isArchiveMintOpen: boolean;
  mediaSeedersByCid: Record<string, number>;
  relicRestoreFlash: Record<string, number>;
  rediscoveredRelics: Array<{ id: string; cid: string; title: string; ts: number }>;
  plantPreview: { x: number; z: number; ok: boolean } | null;
  stamina: number;
  poise: number;
  staggeredUntil: number;
  hp: number;
  hunger: number;
  vitalState: 'healthy' | 'weakened' | 'downed';
  lastVitalSyncAt: number;
  downedReason?: 'starvation' | 'combat' | 'hazard';
  /** P0-7：倒地起始时间（毫秒）；跨刷新从持久化恢复。非倒地时为 null。 */
  downedAt: number | null;
  /** P1-9：等待领取结果落地的产物物件（artifactId → true），按钮据此显示“领取中…”。 */
  pendingOutputClaims: Record<string, boolean>;
  /** P1-22：当前搬运红色预览/放下失败的具体原因（null 表示可放置）。 */
  haulPlacementIssue: string | null;
  soundEvents: { kind: string; actorPeerId: PeerId; actorName?: string; targetId?: string; label?: string; pos: Vec3; radiusM: number; ts: number }[];
  collisionBlockedAt: number;
  lastBlockedBy: string | null;
  witnessLinks: { witnessPeerId: string; targetPeerId: string; targetPos?: Vec3; ts: number }[];
  metabolicByPeer: Record<string, MetabolicSnapshot>;
  isPoseMenuOpen: boolean;
  toast: string | null;
  /** P1-4：toast 上的可点击操作（例如拆除后的 3 秒撤销）。 */
  toastAction: ToastAction | null;
}

export interface ToastAction {
  label: string;
  kind: 'undo_dismantle';
  artifactId: string;
}

const isCoarse = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
const initialQuality = () => {
  const choice = loadQuality();
  return { choice, level: levelFor(choice, isCoarse()) };
};
const initialCameraView = () => viewPatchForCameraMode(loadCameraMode());
const CHAT_HISTORY = 80;
const TOAST_MS = 3_200;

export const useTownStore = create<TownState>(() => ({
  quality: initialQuality(),
  perf: initialPerfRuntime(),
  status: 'loading',
  error: null,
  identity: null,
  chunk: '0_0',
  window: [],
  actorIds: [],
  avatarSeeds: {},
  network: { relays: [], directPeers: 0, trouble: 'none', rejected: {} },
  isArbiter: false,
  arbiter: null,
  weather: 'sunny',
  worldTime: 0,
  chat: [],
  peers: [],
  heatmap: [],
  props: [],
  notes: [],
  knowledge: [],
  worldLog: [],
  portals: [],
  plots: {},
  blocks: 0,
  engine: { tier: 0, state: 'ready', progress: 1, message: '' },
  rental: loadRental(),
  rentalStats: { hosted: [], ticks: 0, ticksThisHour: 0, redeemed: 0, witnessed: 0 },
  natives: [],
  cradleInvite: null,
  isInferring: false,
  standing: { score: 0, isLighthouse: false, quota: BUILD_QUOTA, used: 0 },
  nearbyAgents: [],
  isAfk: false,
  postcard: null,
  lead: null,
  nearby: null,
  nearbyId: null,
  panel: 'none',
  isTuring: loadFog(),
  turing: EMPTY_TURING,
  inspectedId: null,
  replyToName: null,
  inspectorTab: 'card',
  guardCount: 0,
  ritual: null,
  banner: null,
  isHushed: false,
  isQuizzable: false,
  settingsTab: 'view',
  isMeshVisible: false,
  isBuilding: false,
  buildPrefab: 'bench',
  buildCategory: 'objects',
  buildCatalogId: null,
  buildRotY: 0,
  buildMicroName: '',
  buildMicroSpec: null,
  buildMicroPortable: false,
  buildMaterial: 1,
  buildBrush: 'single',
  buildTag: '',
  buildColor: '#c8553d',
  buildLabel: '',
  buildLocked: false,
  useConsensus: true,
  isHosting: true,
  casting: loadCasting('resident'),
  isSeeding: false,
  ownDevices: 0,
  isSelfSync: false,
  serveMode: 'mutual',
  isPublishingTrust: false,
  trustLists: [],
  credits: {},
  exchange: EMPTY_EXCHANGE,
  turnServers: 0,
  controls: loadControls(),
  isLocked: false,
  ...initialCameraView(),
  touchPref: loadTouchPref(),
  isChatSheetOpen: false,
  isCraftOpen: false,
  engineBackend: 'none',
  ballots: [],
  ballotCommits: [],
  ballotReveals: [],
  checkpoints: [],
  isChronicleOpen: false,
  tabLeaseMode: 'active',
  sovereignPeerId: null,
  sovereignKeyPeerId: null,
  thoughtsPerMinute: loadThoughtsPerMinute(),
  plannerEnabled: loadPlannerEnabled(),
  meshLayers: { network: true, economy: false, trust: false, entropy: false },
  agentCards: {},
  thoughtTraces: {},
  artifacts: [],
  landmarks: [],
  inspectedArtifactId: null,
  mediaStationId: null,
  stationModalId: null,
  containerModalId: null,
  activeHauls: [],
  hiddenArtifactIds: [],
  removedArtifactIds: [],
  inventory: emptyInventory(BACKPACK_SLOTS),
  groundItems: [],
  containers: [],
  incidents: [],
  crops: [],
  animals: [],
  relics: [],
  inspectedRelicId: null,
  isArchiveMintOpen: false,
  mediaSeedersByCid: {},
  relicRestoreFlash: {},
  rediscoveredRelics: [],
  plantPreview: null,
  stamina: MAX_STAMINA,
  poise: MAX_POISE,
  staggeredUntil: 0,
  hp: 100,
  hunger: 100,
  vitalState: 'healthy',
  lastVitalSyncAt: Date.now(),
  downedAt: null,
  pendingOutputClaims: {},
  haulPlacementIssue: null,
  soundEvents: [],
  collisionBlockedAt: 0,
  lastBlockedBy: null,
  witnessLinks: [],
  metabolicByPeer: {},
  isPoseMenuOpen: false,
  toast: null,
  toastAction: null,
}));

export const patchTown = useTownStore.setState;

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** 结构化比较：同一引用立即返回，避免周期性轮询用 JSON.stringify 重建大字符串 */
const sameValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!sameValue(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  if (a instanceof Set && b instanceof Set) {
    if (a.size !== b.size) return false;
    for (const value of a) if (!b.has(value)) return false;
    return true;
  }
  if (isPlainRecord(a) && isPlainRecord(b)) {
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(b, key) || !sameValue(a[key], b[key])) return false;
    }
    return true;
  }
  return false;
};

/** 内容未变时跳过更新，避免周期性轮询触发无意义重渲染 */
export const patchIfChanged = <K extends keyof TownState>(key: K, value: TownState[K]): void => {
  if (!sameValue(useTownStore.getState()[key], value)) {
    patchTown({ [key]: value } as Pick<TownState, K>);
  }
};

export const pushChat = (entry: ChatEntry): void =>
  patchTown((s) => ({ chat: [...s.chat, entry].slice(-CHAT_HISTORY) }));

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export const showToast = (toast: string, opts?: { action?: ToastAction; durationMs?: number }): void => {
  clearTimeout(toastTimer);
  // P1-8：toast 是最外层出口，任何调用方漏翻的裸错误码都在这里兜底替换掉。
  const text = isRawErrorCode(toast) ? t('操作没有成功，请稍后再试') : toast;
  patchTown({ toast: text, toastAction: opts?.action ?? null });
  toastTimer = setTimeout(() => patchTown({ toast: null, toastAction: null }), opts?.durationMs ?? TOAST_MS);
};

/** 本机是否有真模型可用。没有时小镇不生成居民，也不替谁说话 */
export const hasLiveModel = (): boolean => {
  const { engine } = useTownStore.getState();
  return engine.tier > 0 && engine.state === 'ready';
};

export const chooseFog = (isTuring: boolean): void => {
  saveFog(isTuring);
  patchTown({ isTuring });
};

export const chooseQuality = (choice: QualityChoice): void => {
  saveQuality(choice);
  patchTown({ quality: { choice, level: levelFor(choice, isCoarse()) }, perf: initialPerfRuntime() });
};

export const chooseControls = (controls: ControlScheme): void => {
  saveControls(controls);
  patchTown({ controls });
};

export const chooseThoughtsPerMinute = (value: number): void => {
  const clamped = Math.max(1, Math.min(12, Math.round(value)));
  try { localStorage.setItem(THOUGHTS_KEY, String(clamped)); } catch { /* 隐私模式下只在本次有效 */ }
  patchTown({ thoughtsPerMinute: clamped });
};

export const choosePlannerEnabled = (enabled: boolean): void => {
  try { localStorage.setItem(PLANNER_KEY, enabled ? '1' : '0'); } catch { /* 隐私模式下只在本次有效 */ }
  patchTown({ plannerEnabled: enabled });
};

export const chooseCameraMode = (mode: CameraMode): void => {
  saveCameraMode(mode);
  patchTown(viewPatchForCameraMode(mode));
};

export const cycleCameraMode = (): CameraMode => {
  const next = nextCameraMode(useTownStore.getState().cameraMode);
  chooseCameraMode(next);
  return next;
};
