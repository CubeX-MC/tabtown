import { useEffect, useState } from 'react';
import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { angleDegrees } from '../app/haulRuntime';
import { artifactTitle } from '../app/artifactCopy';
import { useTown } from '../app/context';
import { t } from '../i18n';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';
import { StationModal } from './StationModal';

/** Pure formatter so mobile omits desktop `[Q/R] / [F] / [E]` keyboard hints. */
export const formatHaulHudText = (opts: {
  title: string;
  massKg: number;
  deg: number;
  helpers: number;
  canMove: boolean;
  isCompact: boolean;
}): string => {
  const mass = Math.round(opts.massKg);
  if (!opts.canMove) {
    return opts.isCompact
      ? t('推不动：{0} ({1}kg) · 喊人搭把手', opts.title, mass)
      : t('推不动：{0} ({1}kg) · 当前合力不足，呼唤更多人搭把手 · [E] 松手', opts.title, mass);
  }
  if (opts.isCompact) {
    return opts.helpers > 1
      ? t('搬运中：{0} · {1}kg · {2} 人 · 朝向 {3}°', opts.title, mass, opts.helpers, opts.deg)
      : t('搬运中：{0} · {1}kg · 朝向 {2}°', opts.title, mass, opts.deg);
  }
  return opts.helpers > 1
    ? t('搬运中：{0} · {1}kg · {2} 人 · 朝向 {3}° · [Q/R] 旋转 · [F] 对齐 · [E] 放下', opts.title, mass, opts.helpers, opts.deg)
    : t('搬运中：{0} · {1}kg · 朝向 {2}° · [Q/R] 旋转 · [F] 对齐 · [E] 放下', opts.title, mass, opts.deg);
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
  const town = useTown();
  const id = useTownStore((s) => s.stationModalId);
  const artifact = useTownStore((s) => s.artifacts.find((a) => a.artifactId === id));
  if (!artifact) return null;
  const physics = resolveArtifactPhysics(artifact);
  const mine = artifact.creatorPeerId === town.peerId || artifact.holderPeerId === town.peerId;
  const run = (err: string | null) => { if (err) showToast(err); };
  return (
    <section className="card actor-card inspector" aria-label={artifactTitle(artifact)}>
      <button type="button" className="link" onClick={() => patchTown({ stationModalId: null })}>{t('收起')}</button>
      <p className="hint">{t('质量 {0} kg', Math.round(physics.massKg))} · {t('耐久 {0} / {1}', Math.round(physics.durability), Math.round(physics.maxDurability))}</p>
      <div className="artifact-actions">
        <button type="button" onClick={() => run(town.startHaul(artifact.artifactId))}>{t('搬运 / 推动')}</button>
        <button type="button" onClick={() => run(town.damageArtifact(artifact.artifactId))}>{t('敲击 / 破坏')}</button>
        {physics.durability < physics.maxDurability && <button type="button" onClick={() => run(town.repairArtifact(artifact.artifactId, 'timber'))}>{t('修复')}</button>}
        {mine && <button type="button" onClick={() => run(town.removeArtifact(artifact.artifactId))}>{t('拆除')}</button>}
      </div>
      <StationBody artifact={artifact} />
    </section>
  );
};

const StationBody = ({ artifact }: { artifact: SemanticArtifact }) => (
  <StationModal artifact={artifact} />
);

export const HaulHud = () => {
  const town = useTown();
  const isCompact = useIsCompactHaulHud();
  const haul = useTownStore((s) => s.activeHauls.find((h) => h.leaderId === town.peerId));
  const artifact = useTownStore((s) => s.artifacts.find((a) => a.artifactId === haul?.artifactId));
  if (!haul || !artifact) return null;
  const physics = resolveArtifactPhysics(artifact);
  const text = formatHaulHudText({
    title: artifactTitle(artifact),
    massKg: physics.massKg,
    deg: angleDegrees(haul.rot),
    helpers: haul.helperIds.length + 1,
    canMove: haul.canMove,
    isCompact,
  });
  return (
    <button type="button" className="nearby card haul-pill" onClick={() => town.finishHaul(artifact.artifactId)}>
      <span>{text}</span>
    </button>
  );
};
