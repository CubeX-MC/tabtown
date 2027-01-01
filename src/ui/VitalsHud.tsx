import { useEffect, useState } from 'react';
import { useTown } from '../app/context';
import { canSoloCrawlHome, hasNearbyRescuer, soloEscapeRemainingMs } from '../app/soloEscape';
import { actors } from '../state/actors';
import { keyLabel } from '../state/keymap';
import { showToast, useTownStore } from '../state/useTownStore';
import { t } from '../i18n';

const Pips = ({ value, tone, shake }: { value: number; tone: 'hp' | 'food'; shake?: boolean }) => (
  <div className={`vital-pips ${tone}${shake ? ' shake' : ''}${value < 25 ? ' pulse' : ''}`} aria-hidden="true">
    {Array.from({ length: 10 }, (_, i) => {
      const fill = Math.max(0, Math.min(1, value / 10 - i));
      return <i key={i} style={{ opacity: 0.22 + fill * 0.78 }} />;
    })}
  </div>
);

/** Hearts and hunger above the hotbar, plus the downed banner (P0-7 solo crawl-home exit). */
export const VitalsHud = () => {
  const town = useTown();
  const hp = useTownStore((s) => s.hp);
  const hunger = useTownStore((s) => s.hunger);
  const vitalState = useTownStore((s) => s.vitalState);
  const downedAt = useTownStore((s) => s.downedAt);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (vitalState !== 'downed') return undefined;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [vitalState]);

  const rescuersNearby = vitalState === 'downed'
    ? hasNearbyRescuer(town.self.id, town.self.pos, actors.values())
    : false;
  const canCrawl = canSoloCrawlHome({ vitalState, downedAt, rescuersNearby, now });
  const remainingSec = Math.max(1, Math.ceil(soloEscapeRemainingMs(vitalState, downedAt, now) / 1000));

  return (
    <>
      {hp < 20 && vitalState !== 'downed' && <div className="vital-vignette" aria-hidden="true" />}
      {vitalState === 'downed' && <div className="vital-downed" aria-hidden="true" />}
      <div className="vitals-dock" role="status" aria-label={t('生命与饥饿')}>
        <Pips value={hp} tone="hp" />
        <Pips value={hunger} tone="food" shake={hunger < 30} />
      </div>
      {vitalState === 'downed' && (
        <div className="downed-banner" role="status">
          <p className="downed-banner-text">{t('你倒下了 — 按 {0} 呼救，等一位居民来救你', keyLabel('distress'))}</p>
          {canCrawl && (
            <button
              type="button"
              className="primary downed-crawl-btn"
              onClick={() => {
                const err = town.crawlBackToPlaza();
                if (err) showToast(err);
              }}
            >
              {t('撑着爬回广场')}
            </button>
          )}
          {!canCrawl && !rescuersNearby && remainingSec > 0 && (
            <p className="downed-banner-hint">{t('撑住：{0} 秒后可以爬回广场', remainingSec)}</p>
          )}
          {!canCrawl && rescuersNearby && (
            <p className="downed-banner-hint">{t('附近有居民，等一等就能获救')}</p>
          )}
        </div>
      )}
    </>
  );
};
