/** Tiny eager module so HudOverlay can decide whether to mount the lazy onboarding chunk. */
export const ONBOARD_KEY = 'tabtown-onboarded-v2';

export const hasSeenOnboarding = (): boolean => {
  try {
    return !!globalThis.localStorage?.getItem(ONBOARD_KEY);
  } catch {
    return false;
  }
};

export const markOnboarded = (): void => {
  try {
    globalThis.localStorage?.setItem(ONBOARD_KEY, '1');
  } catch {
    /* private mode: best effort */
  }
};
