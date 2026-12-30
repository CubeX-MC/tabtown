import { resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { artifactTitle } from '../app/artifactCopy';
import { useTown } from '../app/context';
import { t } from '../i18n';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';
import { StationModal } from './StationModal';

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
  const haul = useTownStore((s) => s.activeHauls.find((h) => h.leaderId === town.peerId));
  const artifact = useTownStore((s) => s.artifacts.find((a) => a.artifactId === haul?.artifactId));
  if (!haul || !artifact) return null;
  const physics = resolveArtifactPhysics(artifact);
  const helpers = haul.helperIds.length + 1;
  const speed = Math.round(haul.speedMultiplier * 100);
  const title = artifactTitle(artifact);
  const text = haul.canMove
    ? t('搬运中：{0} · 质量 {1}kg · 协作 {2} 人 · 移速 {3}% · [E] 放下', title, Math.round(physics.massKg), helpers, speed)
    : t('推不动：{0} ({1}kg) · 当前合力不足，呼唤更多人搭把手 · [E] 松手', title, Math.round(physics.massKg));
  return (
    <button type="button" className="nearby card haul-pill" onClick={() => town.finishHaul(artifact.artifactId)}>
      <span>{text}</span>
    </button>
  );
};
