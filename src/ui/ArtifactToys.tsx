import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import { t } from '../i18n';

const COLORS = ['#c45c4a', '#d8a03a', '#3f7d6a', '#3d5f8a', '#2f2a26', '#f4efe4'] as const;

export const LeaveNote = ({
  placeholder, action, lead, onLeave,
}: {
  placeholder: string;
  action: string;
  lead: string;
  onLeave: (state: string) => void;
}) => {
  const [text, setText] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const line = text.trim();
    if (!line) return;
    onLeave(`${lead}${line}`.slice(0, 120));
    setText('');
  };
  return (
    <form className="artifact-note" onSubmit={submit}>
      <input value={text} maxLength={80} placeholder={placeholder} onChange={(e) => setText(e.target.value)} />
      <button type="submit" disabled={!text.trim()}>{action}</button>
    </form>
  );
};

export const EaselPad = ({ onLeave }: { onLeave: (state: string) => void }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const color = useRef<string>(COLORS[0]);
  const drawing = useRef(false);
  const [picked, setPicked] = useState<string>(COLORS[0]);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !canvas.current) return;
    ctx.fillStyle = '#f7f1e4';
    ctx.fillRect(0, 0, canvas.current.width, canvas.current.height);
  }, []);

  const paint = (e: PointerEvent<HTMLCanvasElement>) => {
    const node = canvas.current;
    const ctx = node?.getContext('2d');
    if (!node || !ctx) return;
    const box = node.getBoundingClientRect();
    const x = (e.clientX - box.left) * (node.width / box.width);
    const y = (e.clientY - box.top) * (node.height / box.height);
    ctx.fillStyle = color.current;
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fill();
  };

  return (
    <div className="easel-pad">
      <canvas
        ref={canvas}
        width={280}
        height={160}
        aria-label={t('画布')}
        onPointerDown={(e) => { drawing.current = true; e.currentTarget.setPointerCapture(e.pointerId); paint(e); }}
        onPointerMove={(e) => { if (drawing.current) paint(e); }}
        onPointerUp={() => { drawing.current = false; }}
      />
      <div className="easel-colors" role="group" aria-label={t('颜料')}>
        {COLORS.map((swatch) => (
          <button
            key={swatch}
            type="button"
            className="easel-swatch"
            style={{ background: swatch }}
            aria-pressed={picked === swatch}
            aria-label={swatch}
            onClick={() => { color.current = swatch; setPicked(swatch); }}
          />
        ))}
      </div>
      <button type="button" className="primary" onClick={() => onLeave('Painted a small study on the easel')}>{t('把这幅画留在架上')}</button>
    </div>
  );
};
