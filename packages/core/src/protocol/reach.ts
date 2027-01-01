/**
 * P1-6 — 全仓统一的可及距离表（单位：米）。
 *
 * 准星判定、2.5D 提示、按键动作与命令校验都从这里取半径，避免“提示说够得着、执行说太远”。
 * 物件（artifact）可以用自身的 `interactionRadius` 覆盖 `REACH.artifact`，由 `resolveInteractionRadius` 统一解析。
 * 本文件是核心包里的叶子模块，不依赖任何其它协议文件。
 */
export const REACH = {
  /** 物件交互默认半径（可被 artifact.interactionRadius 覆盖） */
  artifact: 2.8,
  /** 座位：从座位点量起（略大于物件默认半径，保证从任意方向对准长椅/凳子都提示⇒可坐） */
  seat: 3.0,
  /** 攻击（角色、狩猎） */
  attack: 2.6,
  /** 采集资源点 */
  gather: 3.0,
  /** 拾取地面物品 */
  pickup: 2.5,
  /** 打开容器 / 箱子 */
  container: 2.5,
  /** 作物：浇水与收获 */
  crop: 2.8,
  /** 动物：喂食、收取、狩猎（与准星同半径，避免提示了却够不着） */
  animal: 2.6,
  /** 救助倒地角色 */
  revive: 2.4,
  /** 开启传送门 */
  portal: 4.4,
  /** 公告板 / 图书馆门 / 钟 / 摊位等大件地标 */
  interact: 4.0,
  /** 告示牌改写 */
  sign: 2.6,
  /** 搬运帮手搭把手 */
  assist: 4.2,
  /** 敲击容器 */
  damageProp: 3.0,
} as const;

export type ReachKind = keyof typeof REACH;

/** 归一化评分：距离 / 半径；<= 1 表示够得着。 */
export const reachScore = (distanceM: number, radiusM: number): number =>
  distanceM / Math.max(0.05, radiusM);

/** 半径还差多少米（已够得着时为 0）。 */
export const reachGapM = (distanceM: number, radiusM: number): number =>
  Math.max(0, distanceM - radiusM);
