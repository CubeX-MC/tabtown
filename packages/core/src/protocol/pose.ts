/**
 * Canonical body pose codes shared across browser and headless daemon.
 * Indices are wire values on `transform.pose`; append only. Zero DOM.
 */
export const POSES = [
  'none',
  'run',
  'crouch',
  'sit',
  'lounge',
  'lie',
  'belly',
  'spin',
  'dance',
  'bow',
  'swing',
  'down',
  'cheer',
  'weakened',
] as const;

export type Pose = (typeof POSES)[number];

export const MAX_POSE_CODE = 63;

export const poseCode = (pose: Pose): number => POSES.indexOf(pose);

/** Unknown future pose codes fall back to neutral standing pose. */
export const poseFrom = (code: number | undefined): Pose => POSES[code ?? 0] ?? 'none';

/** Poses users can actively trigger from the pose menu. */
export const MENU_POSES = ['lounge', 'lie', 'belly', 'spin', 'dance', 'bow', 'cheer'] as const satisfies readonly Pose[];
export type MenuPose = (typeof MENU_POSES)[number];
