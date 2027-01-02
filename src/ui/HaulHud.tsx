import { useEffect, useState } from 'react';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { angleDegrees } from '../app/haulRuntime';
import { artifactTitle } from '../app/artifactCopy';
import { useTown } from '../app/context';
import { t } from '../i18n';
import { keyLabel } from '../state/keymap';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import { StationModal } from './StationModal';

/** Pure formatter so mobile omits desktop `[Q/R] / [F] / [E]` keyboard hints. */
export const formatHaulHudText = (opts: {
  title: string;
  massKg: number;
  deg: number;
  helpers: number;
  canMove: boolean;
  isCompact: boolean;
  /** P1-22：帮手也看到搬运条与“G 松手”。 */
  isHelper?: boolean;
}): string => {
  const mass = Math.round(opts.massKg);
  if (opts.isHelper) {
    if (!opts.canMove) return t('合搬中：{0} · {1}kg · 合力不足，喊人帮忙', opts.title, mass);
    return opts.isCompact
      ? t('合搬中：{0} · {1}kg · 跟着队伍走', opts.title, mass)
      : t('合搬中：{0} · {1}kg · 跟着队伍走 · [{2}] 松手', opts.title, mass, keyLabel('haul'));
  }
  if (!opts.canMove) {
    return opts.isCompact
      ? t('推不动：{0} ({1}kg) · 喊人搭把手', opts.title, mass)
      : t('推不动：{0} ({1}kg) · 当前合力不足，呼唤更多人搭把手 · [{2}] 松手', opts.title, mass, keyLabel('inventory'));
  }
  if (opts.isCompact) {
    return opts.helpers > 1
      ? t('搬运中：{0} · {1}kg · {2} 人 · 朝向 {3}°', opts.title, mass, opts.helpers, opts.deg)
      : t('搬运中：{0} · {1}kg · 朝向 {2}°', opts.title, mass, opts.deg);
  }
  const keys = t(
    '[{0}/{1}] 旋转 · [{2}] 对齐 · [{3}] 放下',
    keyLabel('haulRotateCw'), keyLabel('rotateBuild'), keyLabel('haulSnap'), keyLabel('inventory'),
  );
  return opts.helpers > 1
    ? t('搬运中：{0} · {1}kg · {2} 人 · 朝向 {3}° · {4}', opts.title, mass, opts.helpers, opts.deg, keys)
    : t('搬运中：{0} · {1}kg · 朝向 {2}° · {3}', opts.title, mass, opts.deg, keys);
};

const useIsCompactHaulHud = (): boolean => {
  const pref = useTownStore((s) => s.touchPref);
  const [detected, setDetected] = useState(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(window.matchMedia?.('(pointer: coarse)').matches) || window.innerWidth <= 768;
  });
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia?.('(pointer: coarse)');
    const update = () => setDetected(Boolean(mq?.matches) || window.innerWidth <= 768);
    window.addEventListener('resize', update);
    mq?.addEventListener?.('change', update);
    return () => {
      window.removeEventListener('resize', update);
      mq?.removeEventListener?.('change', update);
    };
  }, []);
  if (pref === 'on') return true;
  if (pref === 'off') return false;
  return detected;
};

export const StationHost = () => {
  const id = useTownStore((s) => s.stationModalId);
  const artifact = useTownStore((s) => s.artifacts.find((a) => a.artifactId === id));
  if (!artifact) return null;
  const physics = resolveArtifactPhysics(artifact);
  const title = artifactTitle(artifact);
  const close = () => patchTown({ stationModalId: null });
  return (
    <section className="card actor-card inspector station-panel station-panel-wide" role="dialog" aria-label={title}>
      <header className="station-panel-head">
        <span className="inspector-title">
          <strong>{title}</strong>
          <em className="mini-pill">{Math.round(physics.durability)} / {Math.round(physics.maxDurability)}</em>
        </span>
        <button type="button" className="panel-close-btn" onClick={close} aria-label={t('关闭')}>
          <span className="close-x" aria-hidden="true">×</span>
          <kbd>{keyLabel('cancel')}</kbd>
        </button>
      </header>
      <StationModal artifact={artifact} onClose={close} />
    </section>
  );
};

export const HaulHud = () => {
  const town = useTown();
  const isCompact = useIsCompactHaulHud();
  const haul = useTownStore((s) => s.activeHauls.find((h) => h.leaderId === town.peerId || h.helperIds.includes(town.peerId)));
  const artifact = useTownStore((s) => (haul ? s.artifacts.find((a) => a.artifactId === haul.artifactId) : undefined));
  const issue = useTownStore((s) => s.haulPlacementIssue);
  if (!haul || !artifact) return null;
  const isHelper = haul.leaderId !== town.peerId;
  const physics = resolveArtifactPhysics(artifact);
  const text = formatHaulHudText({
    title: artifactTitle(artifact),
    massKg: physics.massKg,
    deg: angleDegrees(haul.rot),
    helpers: haul.helperIds.length + 1,
    canMove: haul.canMove,
    isCompact,
    isHelper,
  });
  return (
    <button
      type="button"
      className={`nearby card haul-pill${isHelper ? ' helper' : ''}${issue && !isHelper ? ' blocked' : ''}`}
      onClick={() => {
        if (isHelper) {
          const err = town.cancelHaul(artifact.artifactId);
          if (err) showToast(err);
          return;
        }
        const err = town.finishHaul(artifact.artifactId);
        if (err) showToast(err);
      }}
    >
      <span>{text}</span>
      {!isHelper && issue && <em className="haul-issue">{issue}</em>}
    </button>
  );
};
