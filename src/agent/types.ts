import type { ActorAnim, ActorKind, AgentQuirk, ChunkKey, EpisodicHighlight, EpisodicPostcard, PrefabId, Vec3 } from '../types/protocol';

/** 主线程每秒送给 Worker 的感知快照（纯数据，可结构化克隆） */
export interface NearbyActor {
  id: string;
  name: string;
  kind: ActorKind;
  dist: number;
  pos: Vec3;
  anim?: ActorAnim;
}

export interface HeardLine {
  id: string;
  fromId: string;
  fromName: string;
  fromKind: ActorKind;
  text: string;
  /** 被点名，或自己是离说话者最近的智能体 */
  isAddressed: boolean;
}

export interface NoteBrief {
  id: string;
  title: string;
  body: string;
  author: string;
  isMine: boolean;
  /** 由真人写下，值得和一首 */
  isHuman?: boolean;
  /** 已经有诗批注过 */
  hasPoem?: boolean;
}

/** 可以挪动的小摆件；坐标为当前位置，origin 为作者最初的摆放处 */
export interface FurnitureBrief {
  id: string;
  prefabId: PrefabId;
  x: number;
  z: number;
  rotY: number;
  origin: { x: number; z: number };
  movedBy: 'me' | 'human' | 'agent' | null;
  movedByName?: string;
}

/** 风化或虚影中的摆件 */
export interface RuinBrief {
  id: string;
  name: string;
  x: number;
  z: number;
  chunk: ChunkKey;
  ageMs: number;
}

export interface Perception {
  agentId: string;
  name: string;
  kind: ActorKind;
  persona: string;
  pos: Vec3;
  home: { x: number; z: number };
  isMoving: boolean;
  isTownSquare: boolean;
  nearby: NearbyActor[];
  heard: HeardLine[];
  notes: NoteBrief[];
  /** 尚无人/智能体回答的问题 */
  questions: NoteBrief[];
  knowledge: NoteBrief[];
  chunk: ChunkKey;
  quirk: AgentQuirk | null;
  furniture: FurnitureBrief[];
  ruins: RuinBrief[];
  /** AI 噪音预算已用完：只做动作，除非真人直接点名 */
  isHushed: boolean;
  /** 本机已启用真实 LLM（WebGPU/本地桥接）；false 时只做动作、绝不模板发言 */
  hasRealLlm?: boolean;
  /** 此刻手上的动作，发言时优先提到 */
  activity: string;
  timeLabel: string;
  weatherLabel: string;
}

export type AgentAction =
  | { type: 'goto'; x: number; z: number; isSlow?: boolean }
  | { type: 'halt' }
  /** replyTo：正在回答真人的哪一句；没有即为自主发言，受噪音预算约束 */
  | { type: 'say'; text: string; toId?: string; topic?: string; replyTo?: string }
  | { type: 'gesture'; anim: Gesture; ms: number }
  | { type: 'arrange'; propId: string; x: number; z: number; rotY: number }
  | { type: 'remember'; propId: string }
  | { type: 'wave' }
  | { type: 'think' }
  | { type: 'post'; title: string; body: string; tags?: string[]; isPoeticReplyTo?: string }
  | { type: 'answer'; questionId: string; title: string; body: string }
  | { type: 'build'; prefabId: PrefabId };

export type Gesture = Extract<ActorAnim, 'beckon' | 'clap' | 'sit' | 'inspect'>;

export type HighlightEvent = Pick<EpisodicHighlight, 'kind' | 'chunk' | 'pos' | 'otherActorName' | 'rawSummary'>;

export interface Episode {
  at: number;
  kind: 'said' | 'heard' | 'read' | 'answered' | 'posted' | 'built' | 'summary';
  who?: string;
  text: string;
}

export type EngineConfig =
  | { tier: 0 }
  | { tier: 1 | 2 | 3; backend: 'webllm' | 'transformers'; modelId: string; source?: string }
  | { tier: 3; backend: 'bridge'; baseUrl: string; model: string };

/** 代理推理请求：来自低配邻居、群体提问，或本机玩家 */
export interface ProxyRequest {
  requestId: string;
  fromId: string;
  fromName: string;
  prompt: string;
  isSwarm: boolean;
  /** 请求者的本地信誉分，决定调度次序 */
  priority: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface TextEngine {
  generate: (messages: ChatMessage[], maxTokens: number) => Promise<string>;
  /** 是否占用与 3D 渲染相同的 GPU */
  usesGpu: boolean;
  dispose: () => Promise<void>;
}

export interface EngineReport {
  tier: 0 | 1 | 2 | 3;
  state: 'idle' | 'loading' | 'ready' | 'error';
  progress: number;
  message: string;
}

export type ToWorker =
  | { type: 'engine'; config: EngineConfig }
  | { type: 'perceive'; perceptions: Perception[] }
  | { type: 'proxy'; request: ProxyRequest; perception: Perception }
  | { type: 'summarize'; agentId: string; since: number }
  /** 主线程目击的事件：仪式、新传送门、修缮成功 */
  | { type: 'highlight'; agentId: string; event: HighlightEvent }
  | { type: 'retire'; agentId: string };

export type FromWorker =
  | { type: 'beat' }
  | { type: 'actions'; agentId: string; actions: AgentAction[] }
  | { type: 'engine'; report: EngineReport }
  | { type: 'inferring'; isActive: boolean }
  | { type: 'proxy_reply'; agentId: string; request: ProxyRequest; text: string }
  /** 高显著性事件刚刚发生，可以拍照 */
  | { type: 'snapshot'; agentId: string; highlight: EpisodicHighlight }
  | { type: 'postcard'; agentId: string; postcard: EpisodicPostcard; friends: string[]; lines: string[] };
