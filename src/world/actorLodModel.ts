import type { CameraMode } from '../state/cameraMode';

/** Remote actors keep the P3.4 4m exit hysteresis before falling back to far proxies. */
export const NEAR_EXIT_MARGIN_M = 4;

/** True while the local player's own body must be hidden (1P camera or observer/overview). */
export const isSelfHiddenInView = (cameraMode: CameraMode, isFirstPerson: boolean, viewMode?: string): boolean =>
  cameraMode === 'overview' || viewMode === 'observer' || cameraMode === '1p' || isFirstPerson;

export interface LodCandidate {
  id: string;
  dist: number;
  isSelf: boolean;
}

export interface ActorLodSelectionInput {
  cameraMode: CameraMode;
  viewMode?: string;
  isFirstPerson: boolean;
  nearCap: number;
  nearDist: number;
  farDist: number;
  prevNear: ReadonlySet<string>;
  candidates: Iterable<LodCandidate>;
}

export interface ActorLodSelection {
  /** Actors that must mount their full near mesh this frame (self first when visible). */
  near: LodCandidate[];
  /** Remote actors rendered by instanced far proxies (self is never placed here). */
  far: LodCandidate[];
  selfHidden: boolean;
}

/**
 * Pure LOD policy shared by ActorFrameDriver and deterministic tests.
 *
 * Invariants:
 * - The local player is always near when the view shows their body (never counts against nearCap).
 * - The local player is never offered to far proxies.
 * - Remote actors keep the 4m exit hysteresis and near budget.
 */
export const selectActorLod = (
  input: ActorLodSelectionInput,
  nearOut: LodCandidate[] = [],
  farOut: LodCandidate[] = [],
): ActorLodSelection => {
  nearOut.length = 0;
  farOut.length = 0;
  const selfHidden = isSelfHiddenInView(input.cameraMode, input.isFirstPerson, input.viewMode);
  for (const candidate of input.candidates) {
    if (candidate.isSelf) {
      if (!selfHidden) nearOut.push(candidate);
      continue;
    }
    const hysteresis = input.prevNear.has(candidate.id) ? NEAR_EXIT_MARGIN_M : 0;
    if (candidate.dist <= input.nearDist + hysteresis) nearOut.push(candidate);
    else if (candidate.dist <= input.farDist) farOut.push(candidate);
  }
  if (nearOut.length > input.nearCap) {
    nearOut.sort((a, b) => a.dist - b.dist);
    for (const overflow of nearOut.splice(input.nearCap)) {
      if (overflow.dist <= input.farDist) farOut.push(overflow);
    }
  }
  if (nearOut.length < input.nearCap && farOut.length > 0) {
    farOut.sort((a, b) => a.dist - b.dist);
    const take = Math.min(input.nearCap - nearOut.length, farOut.length);
    nearOut.push(...farOut.splice(0, take));
  }
  return { near: nearOut, far: farOut, selfHidden };
};

/** Applies the prevNear -> nextNear transition through the same callbacks the driver uses. */
export const applyNearDiff = (
  prevNear: ReadonlySet<string>,
  nextNear: ReadonlySet<string>,
  onEnter: (id: string) => void,
  onLeave: (id: string) => void,
): void => {
  for (const id of nextNear) if (!prevNear.has(id)) onEnter(id);
  for (const id of prevNear) if (!nextNear.has(id)) onLeave(id);
};

/** Pure mount/visibility rule for a near actor (mirrors ActorMesh's frame update). */
export interface ActorVisibilityInput {
  isSelf: boolean;
  isFirstPerson: boolean;
  isOverview: boolean;
  hidden: boolean;
  hasRig: boolean;
}

export interface ActorVisibility {
  rootVisible: boolean;
  torsoVisible: boolean;
  rigVisible: boolean;
}

export const resolveActorVisibility = (input: ActorVisibilityInput): ActorVisibility => {
  const rootVisible = !input.hidden && !(input.isSelf && (input.isOverview || input.isFirstPerson));
  return {
    rootVisible,
    torsoVisible: rootVisible && !input.hasRig,
    rigVisible: rootVisible && input.hasRig,
  };
};

/**
 * ActorMesh mounts its near mesh when LOD says near, or immediately while the local player's
 * own body is shown by the current view (independent of driver/mesh effect ordering).
 */
export const shouldMountActorMesh = (wantNear: boolean, selfShown: boolean): boolean => wantNear || selfShown;

/** Self-wake latch: if the view shows the local player and the near registry is still cold, wake it. */
export const shouldForceSelfNear = (selfShown: boolean, currentNear: boolean): boolean => selfShown && !currentNear;
