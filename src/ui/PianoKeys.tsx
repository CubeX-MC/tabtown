import { useEffect, useRef, useState } from 'react';
import { playPianoNote } from '../app/noteAudio';
import { t } from '../i18n';

const WHITE = [
  ['C4', 261.63, 'KeyA', 'A'], ['D4', 293.66, 'KeyS', 'S'], ['E4', 329.63, 'KeyD', 'D'],
  ['F4', 349.23, 'KeyF', 'F'], ['G4', 392.0, 'KeyG', 'G'], ['A4', 440.0, 'KeyH', 'H'],
  ['B4', 493.88, 'KeyJ', 'J'], ['C5', 523.25, 'KeyK', 'K'], ['D5', 587.33, 'KeyL', 'L'],
  ['E5', 659.25, 'Semicolon', ';'],
] as const;

const BLACK = [
  ['C#4', 277.18, 'KeyW', 'W', 0], ['D#4', 311.13, 'KeyE', 'E', 1], ['F#4', 369.99, 'KeyT', 'T', 3],
  ['G#4', 415.3, 'KeyY', 'Y', 4], ['A#4', 466.16, 'KeyU', 'U', 5], ['C#5', 554.37, 'KeyO', 'O', 7],
  ['D#5', 622.25, 'KeyP', 'P', 8],
] as const;

const BY_CODE = new Map<string, { note: string; frequency: number }>([
  ...WHITE.map(([note, frequency, code]) => [code, { note, frequency }] as const),
  ...BLACK.map(([note, frequency, code]) => [code, { note, frequency }] as const),
]);

export const pianoPhrase = (notes: readonly string[]): string =>
  `Played on the street piano: ${notes.join(' ')}`.slice(0, 120);

export const PianoKeys = ({ onPhrase }: { onPhrase: (phrase: string) => void }) => {
  const [down, setDown] = useState<ReadonlySet<string>>(new Set());
  const played = useRef<string[]>([]);
  const held = useRef(new Set<string>());

  const press = (note: string, frequency: number) => {
    if (held.current.has(note)) return;
    held.current.add(note);
    playPianoNote(frequency);
    played.current = [...played.current, note].slice(-16);
    setDown(new Set(held.current));
  };
  const release = (note: string) => {
    if (!held.current.delete(note)) return;
    setDown(new Set(held.current));
  };

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea')) return;
      const hit = BY_CODE.get(e.code);
      if (!hit) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      press(hit.note, hit.frequency);
    };
    const onUp = (e: KeyboardEvent) => {
      const hit = BY_CODE.get(e.code);
      if (!hit) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      release(hit.note);
    };
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    return () => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
    };
  }, []);

  return (
    <div className="piano-play">
      <div className="piano-keys" role="group" aria-label={t('钢琴键盘')}>
        {WHITE.map(([note, frequency, , key]) => (
          <button
            key={note}
            type="button"
            className={`piano-white${down.has(note) ? ' down' : ''}`}
            aria-label={note}
            onPointerDown={(e) => { e.preventDefault(); press(note, frequency); }}
            onPointerUp={() => release(note)}
            onPointerLeave={() => release(note)}
          >
            <span>{key}</span>
          </button>
        ))}
        {BLACK.map(([note, frequency, , key, after]) => (
          <button
            key={note}
            type="button"
            className={`piano-black${down.has(note) ? ' down' : ''}`}
            style={{ left: `calc(6px + ${after + 1} * ((100% - 12px) / 10) - 2.8%)` }}
            aria-label={note}
            onPointerDown={(e) => { e.preventDefault(); press(note, frequency); }}
            onPointerUp={() => release(note)}
            onPointerLeave={() => release(note)}
          >
            <span>{key}</span>
          </button>
        ))}
      </div>
      <p className="hint">{t('点琴键，或用 A 到 L 这一排。黑键是 W E T Y U O P。')}</p>
      <button type="button" className="primary" onClick={() => played.current.length > 0 && onPhrase(pianoPhrase(played.current))}>{t('把这段留在琴上')}</button>
    </div>
  );
};
