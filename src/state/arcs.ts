/** 智能体思维弧线：短暂的可视化事件，非响应式，由 MeshOverlay 每帧读取 */
import { t } from '../i18n';
export interface ThoughtArc {
  from: string;
  to: string;
  topic: string;
  /** support = 代理推理时指向受助者的支援脉冲 */
  kind: 'thought' | 'support' | 'native';
  at: number;
}

export const SUPPORT_TOPIC = t('算力支援');
export const NATIVE_TOPIC = 'native_tick';
export const ARC_LIFETIME_MS = 6_000;
const MAX_ARCS = 32;

export const thoughtArcs: { list: readonly ThoughtArc[] } = { list: [] };

export const pushArc = (from: string, to: string, topic: string): void => {
  const now = Date.now();
  const kind: ThoughtArc['kind'] = topic === SUPPORT_TOPIC ? 'support' : topic === NATIVE_TOPIC ? 'native' : 'thought';
  const alive = thoughtArcs.list.filter((a) => now - a.at < ARC_LIFETIME_MS);
  thoughtArcs.list = [...alive, { from, to, topic, kind, at: now }].slice(-MAX_ARCS);
};
