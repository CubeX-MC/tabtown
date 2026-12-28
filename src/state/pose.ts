/**
 * 身体姿势。网络上只在状态包里多带一个小整数，不额外发消息；
 * 编号即数组下标，只能往后追加，否则新旧版本会对不上动作。
 */
export const POSES = ['none', 'run', 'crouch', 'sit', 'lounge', 'lie', 'belly', 'spin', 'dance', 'bow', 'swing', 'down', 'cheer'] as const;
export type Pose = (typeof POSES)[number];

export const MAX_POSE_CODE = 63;
export const poseCode = (pose: Pose): number => POSES.indexOf(pose);
/** 更新的版本可能带来没见过的编号，当作普通站姿 */
export const poseFrom = (code: number | undefined): Pose => POSES[code ?? 0] ?? 'none';

/** 动作菜单里可以主动摆的姿势 */
export const MENU_POSES = ['lounge', 'lie', 'belly', 'spin', 'dance', 'bow', 'cheer'] as const satisfies readonly Pose[];
export type MenuPose = (typeof MENU_POSES)[number];

/** 切磋时的满格体力 */
export const MAX_HEARTS = 10;
