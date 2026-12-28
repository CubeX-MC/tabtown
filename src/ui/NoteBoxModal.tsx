import { useEffect, useRef, useState } from 'react';
import { useTown } from '../app/context';
import { isMelodyMuted, setMelodyMuted } from '../app/recital';
import { playFrequency, playMelody, type MelodyPlayback } from '../app/noteAudio';
import {
  appendStep, decodeMelody, encodeMelody, hasSound, MAX_MELODY_STEPS,
  NOTE_SCALE, noteFrequency, PRESET_TUNES, REST, undoStep, type Melody,
} from '../app/noteBox';
import { Modal } from './Modal';

const SAVE_KEY = 'tabtown-notebox-melody';
const loadSaved = (): Melody => {
  try { return decodeMelody(localStorage.getItem(SAVE_KEY) ?? '') ?? []; } catch { return []; }
};
const save = (melody: Melody) => {
  try {
    if (melody.length > 0) localStorage.setItem(SAVE_KEY, encodeMelody(melody));
    else localStorage.removeItem(SAVE_KEY);
  } catch { /* 隐私模式下不强求 */ }
};

const PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8'] as const;
const PAD_LETTERS = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k'] as const;

/**
 * 广场音符盒：八根五声音条随便敲都不刺耳。敲击即发声，录入开着时同时记进旋律；
 * 旋律可回放、可存本机，也可生成分享码贴到聊天/公告板给别人粘回来听。
 * 敲击与回放只在本机响；按“在广场奏响”才把分享码发给附近的人，由各人本机合成。
 */
export const NoteBoxModal = () => {
  const town = useTown();
  const [isMuted, setMuted] = useState(isMelodyMuted);
  const [melody, setMelody] = useState<Melody>(loadSaved);
  const [isRecording, setRecording] = useState(true);
  const [playingStep, setPlayingStep] = useState(-1);
  const [isPlaying, setPlaying] = useState(false);
  const [importText, setImportText] = useState('');
  const [notice, setNotice] = useState('');
  const playback = useRef<MelodyPlayback | null>(null);

  const stop = () => {
    playback.current?.stop();
    playback.current = null;
    setPlaying(false);
    setPlayingStep(-1);
  };
  useEffect(() => () => playback.current?.stop(), []);

  const update = (next: Melody) => {
    setMelody(next);
    save(next);
  };

  const tap = (step: number) => {
    if (step !== REST) playFrequency(noteFrequency(step));
    if (!isRecording) return;
    const next = appendStep(melody, step);
    if (next === melody) setNotice(`旋律满了（最多 ${MAX_MELODY_STEPS} 步），先回放或删几步。`);
    else { update(next); setNotice(''); }
  };

  const play = (target: Melody = melody) => {
    if (!hasSound(target)) { setNotice('旋律里还没有音，先敲几根音条。'); return; }
    stop();
    setPlaying(true);
    playback.current = playMelody(target, { onStep: setPlayingStep, onDone: stop });
  };
  const perform = () => {
    stop();
    setNotice(town.playMelody(melody) ?? '奏响了，广场上的人都能听见。');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const { activeElement } = document;
      if (activeElement instanceof HTMLInputElement) return;
      if (e.key === ' ' && activeElement instanceof HTMLButtonElement) return; // 空格留给正聚焦的按钮
      const digit = PAD_KEYS.indexOf(e.key as typeof PAD_KEYS[number]);
      const letter = PAD_LETTERS.indexOf(e.key.toLowerCase() as typeof PAD_LETTERS[number]);
      const index = digit >= 0 ? digit : letter;
      if (index >= 0) tap(index);
      else if (e.key === '0' || e.key === ' ') tap(REST);
      else if (e.key === 'Backspace') update(undoStep(melody));
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const importCode = () => {
    const decoded = decodeMelody(importText);
    if (!decoded) { setNotice('这个分享码读不出来，检查一下是不是 TT1- 开头。'); return; }
    update(decoded);
    setImportText('');
    setNotice('旋律已装进音符盒。');
    play(decoded);
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(encodeMelody(melody));
      setNotice('分享码已复制，贴到聊天或公告板就能传给别人。');
    } catch {
      setNotice(`复制失败，手动抄这个：${encodeMelody(melody)}`);
    }
  };

  return (
    <Modal title="音符盒">
      <p className="hint">
        广场东南角的八音盒，五声音阶随便敲都合调。敲音条（或按 1–8 / A S D F G H J K）
        就会响，录入开着时同时记进旋律；0 或空格是休止。敲击和回放只有你听得到，
        按“在广场奏响”才会让附近的人也听见。
      </p>
      <div className="note-pads" role="group" aria-label="音条">
        {NOTE_SCALE.map((note, i) => (
          <button
            key={note.name}
            type="button"
            className="note-pad"
            style={{ background: note.color }}
            aria-label={`敲${note.name}`}
            onClick={() => tap(i)}
          >
            <strong>{note.name}</strong>
            <small>{PAD_KEYS[i]}</small>
          </button>
        ))}
      </div>
      <div className="note-strip" aria-label="当前旋律">
        {melody.length === 0
          ? <span className="hint">旋律是空的，敲几根音条试试。</span>
          : melody.map((step, i) => (
            <span
              key={i}
              className={`note-chip${i === playingStep ? ' playing' : ''}`}
              style={step === REST ? undefined : { background: NOTE_SCALE[step]!.color }}
            >
              {step === REST ? '·' : NOTE_SCALE[step]!.name}
            </span>
          ))}
      </div>
      <div className="row wrap">
        {isPlaying
          ? <button type="button" className="primary" onClick={stop}>停</button>
          : <button type="button" className="primary" onClick={() => play()}>回放旋律</button>}
        <button type="button" disabled={melody.length === 0} onClick={perform}>在广场奏响</button>
        <button type="button" aria-pressed={isRecording} onClick={() => setRecording(!isRecording)}>
          {isRecording ? '录入开' : '录入关（只敲不记）'}
        </button>
        <button type="button" onClick={() => tap(REST)}>加休止</button>
        <button type="button" disabled={melody.length === 0} onClick={() => update(undoStep(melody))}>删一步</button>
        <button type="button" disabled={melody.length === 0} onClick={() => update([])}>清空</button>
        <span className="hint">{melody.length}/{MAX_MELODY_STEPS} 步</span>
      </div>
      <div className="row wrap" aria-label="预置小调">
        <span className="hint">听听现成的：</span>
        {PRESET_TUNES.map((tune) => (
          <button
            key={tune.title}
            type="button"
            onClick={() => { update(tune.melody); setNotice(''); play(tune.melody); }}
          >
            {tune.title}
          </button>
        ))}
      </div>
      <div className="row wrap">
        <code className="note-code">{melody.length > 0 ? encodeMelody(melody) : 'TT1-…'}</code>
        <button type="button" disabled={melody.length === 0} onClick={() => void copyCode()}>复制分享码</button>
      </div>
      <div className="row wrap">
        <input
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder="粘贴别人的分享码，如 TT1-01234321"
          aria-label="导入分享码"
          size={28}
        />
        <button type="button" disabled={importText.trim() === ''} onClick={importCode}>装进来听</button>
      </div>
      <label className="check">
        <input type="checkbox" checked={isMuted} onChange={(e) => { setMuted(e.target.checked); setMelodyMuted(e.target.checked); }} />
        不听别人奏响的旋律
      </label>
      {notice && <p role="status">{notice}</p>}
    </Modal>
  );
};
