/**
 * 模型代玩：主人选了“我自己的角色”后，由模型操作这个角色。
 * 主人一动手就立刻收回，停手一阵子模型再接着来。
 */
export const RESUME_MS = 20_000;

export interface AutopilotDeps {
  /** 选了由模型代玩，并且模型已经就绪 */
  isWanted: () => boolean;
  /** 正在打字、搭建等，不该突然被接走 */
  isBusy: () => boolean;
  isAfk: () => boolean;
  start: () => void;
  /** isResuming 表示停手后模型还会接着来 */
  stop: (isResuming: boolean) => void;
  now?: () => number;
}

export const createAutopilot = ({ isWanted, isBusy, isAfk, start, stop, now = Date.now }: AutopilotDeps) => {
  let isPiloting = false;
  let touchedAt = now();
  const release = () => {
    isPiloting = false;
    if (isAfk()) stop(isWanted());
  };
  return {
    isPiloting: () => isPiloting,
    /** 主人动手了：移动、说话、摆姿势等 */
    touch: () => {
      touchedAt = now();
      if (isPiloting) release();
    },
    /** 刚在设置里选了代玩：不必等，下一轮就开始 */
    engage: () => {
      touchedAt = -Infinity;
    },
    tick: () => {
      if (isBusy()) touchedAt = now();
      if (isPiloting) {
        if (!isWanted() || !isAfk() || isBusy()) release();
        return;
      }
      if (!isWanted() || isAfk() || now() - touchedAt < RESUME_MS) return;
      isPiloting = true;
      start();
    },
  };
};
