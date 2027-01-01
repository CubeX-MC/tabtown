/** 声音开关、共享 Web Audio 上下文与统一总音量闸门，供 app 与 audio 层共同使用。 */
const KEY = 'tabtown-sound';
const AMBIENCE_KEY = 'tabtown-ambience';

let context: AudioContext | null = null;
let noise: AudioBuffer | null = null;
/** 每个 AudioContext 只创建一个总音量节点；所有声源最终都接到它上面，静音时把它拉到 0。 */
const masters = new Map<AudioContext, GainNode>();
const stateListeners = new Set<() => void>();
let boundDocument: Document | null = null;

type AudioStateListener = () => void;

/** 浏览器在用户手势之前不许出声 */
const userHasActivated = (): boolean => {
  try {
    return typeof navigator !== 'undefined'
      && (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation?.hasBeenActive === true;
  } catch {
    return false;
  }
};

const getAudioCtor = (): (typeof AudioContext) | undefined => {
  const g = globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const fromGlobal = g.AudioContext ?? g.webkitAudioContext;
  if (fromGlobal) return fromGlobal;
  try {
    if (typeof window === 'undefined') return undefined;
    const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
    return w.AudioContext ?? w.webkitAudioContext;
  } catch {
    return undefined;
  }
};

const createSwitch = (key: string, onChange: () => void) => {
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
      onChange();
    },
  };
};
export const { isOn: isSoundOn, set: setSoundOn } = createSwitch(KEY, () => notifyAudioState());
/** 风声、雨声、水声与虫鸟，和音效分开开关 */
export const { isOn: isAmbienceOn, set: setAmbienceOn } = createSwitch(AMBIENCE_KEY, () => notifyAudioState());

/** 标签页切到后台时自动让所有声音静默 */
export const isBackgroundMuted = (): boolean => {
  try {
    return typeof document !== 'undefined' && document.hidden === true;
  } catch {
    return false;
  }
};

/** 总静音：用户关掉声音，或标签页在后台 */
export const isAudioMuted = (): boolean => !isSoundOn() || isBackgroundMuted();
export const isSoundAudible = (): boolean => !isAudioMuted();
/** 环境声还要额外受“环境声”开关控制 */
export const isAmbientAudible = (): boolean => isAmbienceOn() && isSoundAudible();

/** 总音量节点此刻应有的增益：静音为 0，其余为 1（各声源自己的音量不变） */
export const masterGainLevel = (): number => (isAudioMuted() ? 0 : 1);

export const applyMasterGain = (): void => {
  const level = masterGainLevel();
  for (const [ctx, gain] of masters) {
    if (ctx.state === 'closed') {
      masters.delete(ctx);
      continue;
    }
    try { gain.gain.value = level; } catch { /* ignore */ }
  }
};

/**
 * 取出（必要时创建）某个 AudioContext 的唯一总音量节点。
 * 共享上下文只会有这一个，所有声源都先连到它，再进入 destination。
 */
export const masterOutput = (ctx: AudioContext): GainNode | null => {
  try {
    const existing = masters.get(ctx);
    if (existing) {
      if (ctx.state === 'closed') {
        masters.delete(ctx);
        return null;
      }
      existing.gain.value = masterGainLevel();
      return existing;
    }
    if (ctx.state === 'closed') return null;
    const gain = ctx.createGain();
    gain.gain.value = masterGainLevel();
    gain.connect(ctx.destination);
    masters.set(ctx, gain);
    ensureVisibilityBinding();
    return gain;
  } catch {
    return null;
  }
};

/** 监听开关 / 前后台变化；返回取消订阅函数，组件与控制器卸载时务必调用 */
export const onAudioStateChange = (listener: AudioStateListener): (() => void) => {
  stateListeners.add(listener);
  ensureVisibilityBinding();
  return () => { stateListeners.delete(listener); };
};

/** 当前订阅者数量，供诊断与测试确认监听器已清理 */
export const audioStateListenerCount = (): number => stateListeners.size;

function handleVisibilityChange(): void {
  notifyAudioState();
}

function notifyAudioState(): void {
  applyMasterGain();
  for (const listener of [...stateListeners]) {
    try { listener(); } catch { /* 一个订阅者出错不影响其它声源 */ }
  }
}

/** 只挂一个 document 级监听；测试里换成新 document 时会先摘掉旧的 */
function ensureVisibilityBinding(): void {
  try {
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    if (boundDocument === document) return;
    if (boundDocument && typeof boundDocument.removeEventListener === 'function') {
      boundDocument.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    boundDocument = document;
  } catch { /* ignore */ }
}

/** 当前正在使用的共享 AudioContext（可能还没创建） */
export const currentSoundContext = (): AudioContext | null =>
  context && context.state !== 'closed' ? context : null;

/**
 * 在用户手势里同步创建 / 恢复共享 AudioContext（不检查 userActivation，调用方负责只在手势里用）。
 * 与 unlockGramophoneAudio() 保持同一套行为。
 */
export const unlockSoundContext = (): AudioContext | null => {
  try {
    const Ctor = getAudioCtor();
    if (!Ctor) return null;
    if (!context || context.state === 'closed') context = new Ctor();
    if (context.state === 'suspended') {
      try {
        const pending = context.resume();
        if (pending && typeof pending.catch === 'function') void pending.catch(() => { /* ignore autoplay restriction */ });
      } catch { /* ignore autoplay restriction */ }
    }
    masterOutput(context);
    ensureVisibilityBinding();
    return context;
  } catch {
    return null;
  }
};

export const noiseOf = (ctx: AudioContext): AudioBuffer => {
  if (noise) return noise;
  noise = ctx.createBuffer(1, ctx.sampleRate / 4, ctx.sampleRate);
  noise.getChannelData(0).forEach((_, i, data) => { data[i] = Math.random() * 2 - 1; });
  return noise;
};

/** 用户还没碰过页面时浏览器不许出声，此时不创建，免得控制台报警告 */
export const soundContext = (): AudioContext | null => {
  try {
    if (context && context.state !== 'closed') return context;
    if (!userHasActivated()) return null;
    return unlockSoundContext();
  } catch {
    return null;
  }
};
