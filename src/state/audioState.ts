/** 声音开关与共享 Web Audio 上下文，供 app 与 audio 层共同使用。 */
const KEY = 'tabtown-sound';
const AMBIENCE_KEY = 'tabtown-ambience';

let context: AudioContext | null = null;
let noise: AudioBuffer | null = null;

const createSwitch = (key: string) => {
  let isOn: boolean | null = null;
  const read = (): boolean => {
    try { return localStorage.getItem(key) !== 'off'; } catch { return true; }
  };
  return {
    isOn: (): boolean => {
      isOn ??= read();
      return isOn;
    },
    set: (next: boolean): void => {
      isOn = next;
      try { localStorage.setItem(key, next ? 'on' : 'off'); } catch { /* 隐私模式下只在本次有效 */ }
    },
  };
};
export const { isOn: isSoundOn, set: setSoundOn } = createSwitch(KEY);
/** 风声、雨声、水声与虫鸟，和音效分开开关 */
export const { isOn: isAmbienceOn, set: setAmbienceOn } = createSwitch(AMBIENCE_KEY);

export const noiseOf = (ctx: AudioContext): AudioBuffer => {
  if (noise) return noise;
  noise = ctx.createBuffer(1, ctx.sampleRate / 4, ctx.sampleRate);
  noise.getChannelData(0).forEach((_, i, data) => { data[i] = Math.random() * 2 - 1; });
  return noise;
};

/** 用户还没碰过页面时浏览器不许出声，此时不创建，免得控制台报警告 */
export const soundContext = (): AudioContext | null => {
  if (typeof AudioContext === 'undefined' || (!context && !navigator.userActivation?.hasBeenActive)) return null;
  context ??= new AudioContext();
  return context;
};
