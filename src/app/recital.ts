import type { ActorRuntime } from '../state/actors';
import { showToast } from '../state/useTownStore';
import type { LinkPayload, Vec3 } from '../types/protocol';
import { TOWN_CHUNK } from './builder';
import { playMelody, type MelodyPlayback } from './noteAudio';
import { decodeMelody, encodeMelody, hasSound, melodyDurationMs, type Melody } from './noteBox';
import { LANDMARKS } from '../world/layout';
import { t } from '../i18n';

export type MelodyEvent = Extract<LinkPayload, { type: 'melody_play' }>;
/** 离音符盒多远还能听见，以及要站多近才能奏响 */
export const HEARING_M = 26;
export const PLAYING_M = 8;
/** 位置同步有延迟，核对时留一点余量 */
const SLACK_M = 4;
const REST_MS = 6_000;
const MUTE_KEY = 'tabtown-melody-muted';

const distanceToBox = (pos: { x: number; z: number }) => Math.hypot(pos.x - LANDMARKS.noteBox.x, pos.z - LANDMARKS.noteBox.z);
/** 声音随听者与音符盒的距离减弱，0 即听不见 */
export const loudnessAt = (distance: number): number => (distance >= HEARING_M ? 0 : (1 - distance / HEARING_M) ** 1.5);

export const isMelodyMuted = (): boolean => {
  try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; }
};
export const setMelodyMuted = (isMuted: boolean): void => {
  try { localStorage.setItem(MUTE_KEY, isMuted ? '1' : '0'); } catch { /* 隐私模式下只在本次有效 */ }
};

export interface RecitalDeps {
  self: ActorRuntime;
  chunk: () => string;
  broadcast: (payload: LinkPayload) => void;
  positionOf: (actorId: string) => { pos: Vec3; name: string } | undefined;
}

/** 在广场奏响一段旋律：只发分享码，各人在本机合成。同一时间只有一段在响 */
export const createRecital = ({ self, chunk, broadcast, positionOf }: RecitalDeps) => {
  let current: MelodyPlayback | null = null;
  let busyUntil = 0;
  const start = (melody: Melody) => {
    current?.stop();
    busyUntil = Date.now() + melodyDurationMs(melody) + REST_MS;
    current = playMelody(melody, { volume: loudnessAt(distanceToBox(self.pos)) });
  };
  return {
    /** 返回错误说明，成功为 null */
    perform: (melody: Melody): string | null => {
      if (!hasSound(melody)) return t('旋律里还没有音，先敲几根音条');
      if (chunk() !== TOWN_CHUNK || distanceToBox(self.pos) > PLAYING_M) return t('走到音符盒旁边再奏响');
      const wait = Math.ceil((busyUntil - Date.now()) / 1000);
      if (wait > 0) return t('音符盒还在响，{0} 秒后再来', wait);
      broadcast({ type: 'melody_play', actorId: self.id, code: encodeMelody(melody) });
      start(melody);
      return null;
    },
    onRemote: ({ actorId, code }: MelodyEvent): boolean => {
      const player = positionOf(actorId);
      const melody = decodeMelody(code);
      if (!player || !melody || !hasSound(melody) || chunk() !== TOWN_CHUNK || Date.now() < busyUntil) return false;
      if (distanceToBox(player.pos) > PLAYING_M + SLACK_M || isMelodyMuted() || loudnessAt(distanceToBox(self.pos)) === 0) return false;
      start(melody);
      showToast(t('{0} 在音符盒奏响了一段旋律', player.name));
      return true;
    },
    close: () => current?.stop(),
  };
};
