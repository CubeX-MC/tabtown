import { useTownStore } from '../state/useTownStore';
import { t } from '../i18n';

const Pips = ({ value, tone, shake }: { value: number; tone: 'hp' | 'food'; shake?: boolean }) => (
  <div className={`vital-pips ${tone}${shake ? ' shake' : ''}${value < 25 ? ' pulse' : ''}`} aria-hidden="true">
    {Array.from({ length: 10 }, (_, i) => {
      const fill = Math.max(0, Math.min(1, value / 10 - i));
      return <i key={i} style={{ opacity: 0.22 + fill * 0.78 }} />;
    })}
  </div>
);

/** Hearts and hunger above the hotbar, plus the downed banner. No respawn control. */
export const VitalsHud = () => {
  const hp = useTownStore((s) => s.hp);
  const hunger = useTownStore((s) => s.hunger);
  const vitalState = useTownStore((s) => s.vitalState);
  return (
    <>
      {hp < 20 && vitalState !== 'downed' && <div className="vital-vignette" aria-hidden="true" />}
      {vitalState === 'downed' && <div className="vital-downed" aria-hidden="true" />}
      <div className="vitals-dock" role="status" aria-label={t('生命与饥饿')}>
        <Pips value={hp} tone="hp" />
        <Pips value={hunger} tone="food" shake={hunger < 30} />
      </div>
      {vitalState === 'downed' && (
        <p className="downed-banner" role="status">{t('你倒下了 — 按 [H] 呼救，等一位居民来救你')}</p>
      )}
    </>
  );
};
