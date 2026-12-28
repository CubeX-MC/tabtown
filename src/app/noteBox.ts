/**
 * 广场音符盒的纯逻辑：五声音阶、旋律录入、分享码编解码、回放排程。
 * 不碰 WebAudio 与 DOM——发声在 noteAudio.ts，界面在 NoteBoxModal。
 * 五声音阶的好处：随便敲都不刺耳，访客不用懂乐理也能拼出像样的调子。
 */
import { t } from '../i18n';

export interface NoteDef {
  /** 唱名 */
  name: string;
  /** 相对 C4 的半音数 */
  semitones: number;
  color: string;
}

/** C 大调五声音阶一个八度多三个音：宫 商 角 徵 羽 宫 商 角 */
export const NOTE_SCALE: readonly NoteDef[] = [
  { name: t('宫'), semitones: 0, color: '#c8553d' },
  { name: t('商'), semitones: 2, color: '#cf9240' },
  { name: t('角'), semitones: 4, color: '#94ad4e' },
  { name: t('徵'), semitones: 7, color: '#5b8a72' },
  { name: t('羽'), semitones: 9, color: '#5b7a8c' },
  { name: t('宫′'), semitones: 12, color: '#7a5c8c' },
  { name: t('商′'), semitones: 14, color: '#b5657f' },
  { name: t('角′'), semitones: 16, color: '#c8553d' },
] as const;

const C4_HZ = 261.63;
export const noteFrequency = (index: number): number =>
  C4_HZ * 2 ** ((NOTE_SCALE[index]?.semitones ?? 0) / 12);

/** 旋律的一步：0–7 是音阶下标，REST 是休止 */
export const REST = -1;
export type MelodyStep = number;
export type Melody = readonly MelodyStep[];

export const MAX_MELODY_STEPS = 32;

export const isValidStep = (step: number): boolean =>
  Number.isInteger(step) && (step === REST || (step >= 0 && step < NOTE_SCALE.length));

/** 追加一步；满了或步非法时原样返回（调用方据长度变化判断是否录入成功） */
export const appendStep = (melody: Melody, step: MelodyStep): Melody =>
  isValidStep(step) && melody.length < MAX_MELODY_STEPS ? [...melody, step] : melody;

export const undoStep = (melody: Melody): Melody => melody.slice(0, -1);

/** 有没有真音（全是休止的旋律回放等于没声音） */
export const hasSound = (melody: Melody): boolean => melody.some((s) => s !== REST);

/**
 * 分享码：`TT1-` + 每步一个字符（0–7 是音，8 是休止）。
 * 贴进聊天或公告板就能传给别人，对方粘回音符盒即可回放。
 */
const CODE_PREFIX = 'TT1-';
export const encodeMelody = (melody: Melody): string =>
  CODE_PREFIX + melody.map((s) => (s === REST ? '8' : String(s))).join('');

/** 解码分享码；格式不对、超长或含非法字符一律返回 null，不猜 */
export const decodeMelody = (code: string): Melody | null => {
  const trimmed = code.trim().toUpperCase();
  if (!trimmed.startsWith(CODE_PREFIX)) return null;
  const body = trimmed.slice(CODE_PREFIX.length);
  if (body.length === 0 || body.length > MAX_MELODY_STEPS || !/^[0-8]+$/.test(body)) return null;
  return [...body].map((ch) => (ch === '8' ? REST : Number(ch)));
};

export interface ScheduledNote {
  /** 距回放开始的毫秒数 */
  atMs: number;
  step: MelodyStep;
  frequency: number;
}

export const DEFAULT_BPM = 112;
/** 每步一个四分音符；休止只占时间不出声 */
export const scheduleMelody = (melody: Melody, bpm = DEFAULT_BPM): ScheduledNote[] => {
  const stepMs = 60_000 / bpm;
  return melody.flatMap((step, i) =>
    step === REST ? [] : [{ atMs: i * stepMs, step, frequency: noteFrequency(step) }]);
};

export const melodyDurationMs = (melody: Melody, bpm = DEFAULT_BPM): number =>
  melody.length * (60_000 / bpm);

export interface PresetTune {
  title: string;
  melody: Melody;
}

/** 预置小调：传统曲调改编到五声音阶，敲开就能听，也可在此基础上改 */
export const PRESET_TUNES: readonly PresetTune[] = [
  {
    title: t('茉莉花（片段）'),
    // 徵 羽 宫′ 羽 宫′ 商′ 宫′ 羽 徵 徵 羽 宫′ 羽 徵 商
    melody: [3, 4, 5, 4, 5, 6, 5, 4, 3, 3, 4, 5, 4, 3, 1],
  },
  {
    title: t('小星星（片段）'),
    // 宫 宫 徵 徵 羽 羽 徵— 角 角 商 商 宫 宫 商—
    melody: [0, 0, 3, 3, 4, 4, 3, REST, 2, 2, 1, 1, 0, 0, 1, REST],
  },
  {
    title: t('广场晨光（原创示例）'),
    melody: [0, 2, 3, 4, 5, 4, 3, 2, 3, 4, 5, 6, 5, REST, 3, REST],
  },
] as const;
