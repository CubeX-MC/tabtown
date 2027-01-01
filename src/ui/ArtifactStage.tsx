import { useEffect, useState } from 'react';
import { gardenStateAt, getSmallvilleTemplate } from '../../packages/core/src/protocol/smallvilleCatalog';
import { canPocketArtifact, resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { evaluateGramophoneState } from '../../packages/core/src/protocol/stations';
import { isFountainArtifact, isLampArtifact, isPianoArtifact } from '../../packages/core/src/protocol/commands';
import { artifactTitle, humanArtifactState, mutateHint } from '../app/artifactCopy';
import { actorDisplayName } from '../app/actorCopy';
import { useTown } from '../app/context';
import { dismantleArtifactWithConfirm, noteDismantleKeyRelease, repairArtifactWithFeedback } from '../app/interact';
import { lang, t } from '../i18n';
import { actors } from '../state/actors';
import { keyLabel } from '../state/keymap';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';
import {
  decideArtifactStageKey,
  findAnyRepairMaterial,
  findPeerHaul,
  isArtifactDamaged,
  isArtifactOwner,
  isArtifactStageInputElement,
  isPortalArtifact,
} from '../world/directActions';
import { EaselPad, LeaveNote } from './ArtifactToys';
import { BallotBoxSection } from './BallotBoxSection';
import { PianoKeys } from './PianoKeys';
import { StationModal } from './StationModal';

const NOTES: Record<string, { verb: string; lead: string; placeholder: string; action: string }> = {
  public_chalkboard: { verb: 'write', lead: 'Chalked: ', placeholder: t('在黑板上写一句'), action: t('写上黑板') },
  plaza_microphone: { verb: 'speak', lead: 'Announced: ', placeholder: t('对着麦克风说一句'), action: t('说出去') },
  journal_desk: { verb: 'write', lead: 'Wrote: ', placeholder: t('在日记里写一句'), action: t('写进日记') },
  cafe_counter: { verb: 'order', lead: 'Ordered: ', placeholder: t('点一份'), action: t('下单') },
  market_display: { verb: 'ask', lead: 'Asked at the stall: ', placeholder: t('问问摊主'), action: t('问一声') },
  library_bookshelf: { verb: 'read', lead: 'Reading: ', placeholder: t('翻开哪一本'), action: t('开始读') },
};

const ACCESS_META = {
  public: { label: t('公开'), color: '#2f8f83' },
  holder_only: { label: t('仅持有人'), color: '#c45c4a' },
  claim_gated: { label: t('承诺函限定'), color: '#d0932c' },
  trust_gated: { label: t('信任限定'), color: '#4d6fa3' },
} as const;

const cleanText = (raw: string): string => raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();

const resolvePeerName = (peerId: string | undefined, selfPeerId: string): string | null => {
  if (!peerId || peerId === 'world' || peerId === 'system' || peerId === 'seed') return null;
  if (peerId === selfPeerId) {
    const selfName = [...actors.values()].find((a) => a.ownerPeerId === selfPeerId)?.name;
    return selfName ? cleanText(actorDisplayName(selfName)) : peerId.slice(0, 6);
  }
  const hit = [...actors.values()].find((a) => a.ownerPeerId === peerId)?.name;
  return hit ? cleanText(actorDisplayName(hit)) : peerId.slice(0, 6);
};

const durabilityColor = (ratio: number): string => {
  if (ratio >= 0.6) return '#5ea06d';
  if (ratio >= 0.3) return '#d69b3a';
  return '#cc5646';
};

export const ArtifactStage = ({ artifact }: { artifact: SemanticArtifact }) => {
  const town = useTown();
  const [verb, setVerb] = useState('');
  const [nextState, setNextState] = useState('');
  const inv = useTownStore((s) => s.inventory);
  const activeHauls = useTownStore((s) => s.activeHauls);
  const tpl = getSmallvilleTemplate(artifact.catalogId);
  const isStation = artifact.station?.kind === 'smelter' || artifact.station?.kind === 'workbench' || artifact.catalogId === 'cooking_stove' || artifact.catalogId === 'craft_workbench';
  const [showNotes, setShowNotes] = useState(!tpl && !isStation);
  const [notesOpen, setNotesOpen] = useState(false);
  const canEdit = artifact.accessRule === 'public' || artifact.holderPeerId === town.peerId;
  const live = humanArtifactState(artifact);
  const title = artifactTitle(artifact);
  const note = artifact.catalogId ? NOTES[artifact.catalogId] : undefined;
  const physics = resolveArtifactPhysics(artifact);
  const durRatio = physics.maxDurability > 0
    ? Math.max(0, Math.min(1, physics.durability / physics.maxDurability))
    : 0;
  const accessMeta = ACCESS_META[artifact.accessRule] ?? ACCESS_META.public;
  const creatorName = resolvePeerName(artifact.creatorPeerId, town.peerId);
  const holderName = resolvePeerName(artifact.holderPeerId, town.peerId);
  const repairItem = findAnyRepairMaterial(inv);
  const damaged = isArtifactDamaged(artifact);
  const canRepair = damaged && !!repairItem;
  const mine = isArtifactOwner(artifact, town.peerId);
  const peerHaul = findPeerHaul(activeHauls, artifact.artifactId, town.peerId);
  const pocketable = canPocketArtifact(artifact);
  const gramophone = artifact.station?.kind === 'gramophone' ? artifact.station.gramophone : null;
  const gramDisc = gramophone?.disc ?? null;
  const gramPlaying = gramophone ? evaluateGramophoneState(gramophone, Date.now()).isPlaying : false;
  const landmark = useTownStore((s) => s.landmarks.find((l) => l.id === artifact.artifactId));
  const landmarkAliases = landmark ? Object.values(landmark.aliases).filter((alias) => alias.trim().length > 0) : [];

  const act = (action: string, state: string) => {
    const err = town.mutateArtifact(artifact.artifactId, action, state);
    if (err) showToast(mutateHint(err));
  };

  const runPrimary = (): boolean => {
    if (isPortalArtifact(artifact)) {
      patchTown({ inspectedArtifactId: null, panel: 'portal' });
      return true;
    }
    if (isLampArtifact(artifact)) {
      const err = town.toggleLamp(artifact.artifactId);
      if (err) showToast(mutateHint(err));
      return true;
    }
    if (isFountainArtifact(artifact)) {
      const err = town.wishAtFountain(artifact.artifactId);
      if (err) showToast(mutateHint(err));
      return true;
    }
    if (artifact.propKind === 'bench') {
      town.sit();
      return true;
    }
    if (gramophone && gramDisc) {
      const err = town.gramophoneToggle(artifact.artifactId);
      if (err) showToast(err);
      return true;
    }
    return false;
  };
  const hasPrimary = isPortalArtifact(artifact)
    || isLampArtifact(artifact)
    || isFountainArtifact(artifact)
    || artifact.propKind === 'bench'
    || Boolean(gramophone && gramDisc);

  const runHaul = () => {
    if (peerHaul) {
      const err = town.assistHaul(artifact.artifactId);
      if (err) showToast(err);
      else {
        showToast(t('已加入合搬「{0}」', title));
        patchTown({ inspectedArtifactId: null });
      }
      return;
    }
    const err = pocketable ? town.pickupArtifact(artifact.artifactId) : town.startHaul(artifact.artifactId);
    if (err) showToast(mutateHint(err));
    else patchTown({ inspectedArtifactId: null });
  };

  const runRepair = () => {
    if (canRepair && repairItem) repairArtifactWithFeedback(town, artifact, repairItem);
  };

  const runDismantle = (source: 'key' | 'pointer' = 'pointer') => {
    if (!mine) return;
    if (dismantleArtifactWithConfirm(town, artifact, { source })) {
      patchTown({ inspectedArtifactId: null });
    }
  };

  const runHide = () => {
    if (mine) return;
    town.hideArtifact(artifact.artifactId);
    patchTown({ inspectedArtifactId: null });
  };

  const runDamage = () => {
    const err = town.damageArtifact(artifact.artifactId);
    if (err) showToast(mutateHint(err));
  };

  useEffect(() => {
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Delete' || e.code === 'Backspace') noteDismantleKeyRelease();
    };
    const onKey = (e: KeyboardEvent) => {
      // P1-4：长按产生的重复事件不再触发（拆除确认必须松开再按）。
      if (e.repeat) return;
      if (e.metaKey || e.altKey || e.ctrlKey) return;
      const isTyping = isArtifactStageInputElement(e.target) || isArtifactStageInputElement(document.activeElement);
      const action = decideArtifactStageKey(e.code, {
        isTyping,
        canHaul: true,
        canPrimary: hasPrimary,
        canRepair,
        canDamage: true,
        isOwner: mine,
        canHide: !mine,
      });
      if (action === 'noop') return;
      e.preventDefault();
      e.stopPropagation();
      switch (action) {
        case 'haul':
          runHaul();
          return;
        case 'primary':
          runPrimary();
          return;
        case 'repair':
          runRepair();
          return;
        case 'damage':
          runDamage();
          return;
        case 'dismantle':
          runDismantle('key');
          return;
        case 'hide':
          runHide();
          return;
        case 'close':
          patchTown({ inspectedArtifactId: null });
          return;
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  });

  return (
    <section className="card actor-card inspector artifact-stage" aria-label={title}>
      <header className="station-panel-head">
        <span className="inspector-title"><strong>{title}</strong></span>
        <button type="button" className="panel-close-btn" onClick={() => patchTown({ inspectedArtifactId: null })} aria-label={t('关闭')}>
          <span className="close-x" aria-hidden="true">×</span>
          <kbd>{keyLabel('cancel')}</kbd>
        </button>
      </header>
      <div className="artifact-meta-strip">
        <span className="artifact-access-badge">
          <i className="artifact-access-dot" style={{ background: accessMeta.color }} aria-hidden="true" />
          {accessMeta.label}
        </span>
        {creatorName && <span className="artifact-owner-text">{t('创建者')} {creatorName}</span>}
        {holderName && holderName !== creatorName && <span className="artifact-owner-text">{t('持有人')} {holderName}</span>}
      </div>
      {landmark && (
        <p className="hint artifact-landmark">
          {t('地标名：{0}', landmark.canonical_name || (landmark.source === 'natural' ? t('未命名奇观') : t('未命名地标')))}
          {' · '}{landmark.status === 'destroyed' ? t('已毁') : t('尚存')}
          {landmarkAliases.length > 0 && <> · {t('别名：{0}', landmarkAliases.join(t('、')))}</>}
        </p>
      )}
      <div className="artifact-metrics">
        <span className="hint">{t('质量 {0} kg', Math.round(physics.massKg))} · {t('耐久 {0} / {1}', Math.round(physics.durability), Math.round(physics.maxDurability))}</span>
        <div
          className="artifact-dur-bar"
          role="progressbar"
          aria-valuenow={Math.round(physics.durability)}
          aria-valuemin={0}
          aria-valuemax={Math.round(physics.maxDurability)}
        >
          <i style={{ width: `${Math.round(durRatio * 100)}%`, background: durabilityColor(durRatio) }} />
        </div>
      </div>
      {isStation && (
        <button type="button" className="link" onClick={() => setNotesOpen(!notesOpen)}>{notesOpen ? t('收起说明') : t('笔记 / 扮演状态')}</button>
      )}
      {(!isStation || notesOpen) && live && <p className="artifact-now">{artifact.catalogId === 'garden_bed' ? gardenStateAt(artifact.stateText, artifact.lastMutatedAt, Date.now()) : live}</p>}
      {canEdit && <StationModal artifact={artifact} />}
      {artifact.lastActorName && <p className="hint">{t('最近使用：{0}', cleanText(artifact.lastActorName))}</p>}
      {!canEdit && <p className="hint">{t('这件东西现在不让你动')}</p>}
      {isPortalArtifact(artifact) && (
        <div className="artifact-actions">
          <button type="button" className="primary" onClick={runPrimary}>
            <kbd>{keyLabel('artifactPrimary')}</kbd>{t('开启传送门')}
          </button>
        </div>
      )}
      {isLampArtifact(artifact) && (
        <div className="artifact-actions">
          <button type="button" onClick={runPrimary}>
            <kbd>{keyLabel('artifactPrimary')}</kbd>{artifact.activityKind === 'off' || artifact.stateText === 'off' ? t('点亮路灯') : t('熄灭路灯')}
          </button>
        </div>
      )}
      {isFountainArtifact(artifact) && (
        <div className="artifact-actions">
          <button type="button" onClick={runPrimary}>
            <kbd>{keyLabel('artifactPrimary')}</kbd>{t('向喷泉许愿')}
          </button>
        </div>
      )}
      {artifact.propKind === 'bench' && (
        <div className="artifact-actions">
          <button type="button" onClick={runPrimary}>
            <kbd>{keyLabel('artifactPrimary')}</kbd>{t('坐下')}
          </button>
        </div>
      )}
      {gramophone && (
        <div className="artifact-actions">
          <p className="hint">{gramDisc ? t('当前唱片：{0}', gramDisc.title) : t('空置 · 手持黑胶唱片按 {0} 播放', keyLabel('artifactPrimary'))}</p>
          {gramDisc && (
            <>
              <button type="button" onClick={runPrimary}><kbd>{keyLabel('artifactPrimary')}</kbd>{gramPlaying ? t('暂停') : t('播放')}</button>
              <button type="button" onClick={() => { const hasSpace = useTownStore.getState().inventory.slots.some((s) => s === null); const err = town.gramophoneEject(artifact.artifactId); if (err) showToast(err); else if (hasSpace) showToast(t('⏏ 已弹出唱片：《{0}》', gramDisc.title)); }}>{t('取出唱片')}</button>
              <button type="button" onClick={() => { const err = town.restoreRelic(gramDisc.id, false); if (err) showToast(err); else showToast(t('已拂去灰尘，状态恢复全新')); }}>{t('擦拭除尘')}</button>
            </>
          )}
        </div>
      )}
      <div className="artifact-actions">
        <button type="button" onClick={runHaul}>
          <kbd>{keyLabel('haul')}</kbd>{peerHaul ? t('搭把手合搬') : pocketable ? t('拾取') : t('搬运 / 推动')}
        </button>
        {canRepair && (
          <button type="button" onClick={runRepair}>
            <kbd>{keyLabel('artifactRepair')}</kbd>{t('修复')}
          </button>
        )}
        <button type="button" onClick={runDamage}><kbd>{keyLabel('artifactDamage')}</kbd>{t('敲击 / 破坏')}</button>
        {mine && <button type="button" onClick={() => runDismantle('pointer')}><kbd>{keyLabel('dismantle')}</kbd>{t('拆除')}</button>}
        {!mine && <button type="button" onClick={runHide}><kbd>{keyLabel('artifactHide')}</kbd>{t('本地隐藏')}</button>}
      </div>
      {artifact.catalogId === 'ballot_box' && <BallotBoxSection />}
      {canEdit && isPianoArtifact(artifact) && <PianoKeys onPhrase={(phrase) => { const err = town.playPiano(artifact.artifactId, phrase); if (err) showToast(mutateHint(err)); }} />}
      {canEdit && artifact.catalogId === 'painting_easel' && <EaselPad onLeave={(state) => act('paint', state)} />}
      {canEdit && note && <LeaveNote {...note} onLeave={(state) => act(note.verb, state)} />}
      {canEdit && !isStation && tpl && tpl.quickActions.length > 0 && (
        <div className="artifact-actions">
          {tpl.quickActions.map((qa) => (
            <button key={qa.id} type="button" onClick={() => act(qa.verb, qa.stateText)}>
              {lang === 'en' ? qa.labelEn : qa.labelZh}
            </button>
          ))}
        </div>
      )}
      {canEdit && tpl && !isStation && (
        <button type="button" className="link" onClick={() => setShowNotes(!showNotes)}>{showNotes ? t('收起说明') : t('改写给别人看的说明')}</button>
      )}
      {canEdit && (showNotes || (isStation && notesOpen)) && (
        <form className="stack" onSubmit={(e) => {
          e.preventDefault();
          act(verb || t('互动'), nextState);
          setVerb('');
          setNextState('');
        }}>
          <input value={verb} maxLength={24} placeholder={t('动作（如：点单/题字）')} onChange={(e) => setVerb(e.target.value)} />
          <input value={nextState} maxLength={120} placeholder={t('写下新的物件状态')} onChange={(e) => setNextState(e.target.value)} />
          <button type="submit" disabled={!nextState.trim()}>{t('更新状态')}</button>
        </form>
      )}
      {artifact.historyTail.length > 0 && (
        <div className="artifact-history-wrap" aria-label={t('变更记录')}>
          <ul className="artifact-history">
            {[...artifact.historyTail].reverse().slice(0, 5).map((h, i) => {
              const actor = resolvePeerName(h.actorPeerId, town.peerId);
              const preview = cleanText(humanArtifactState({ ...artifact, stateText: cleanText(h.statePreview), lastMutatedAt: 0 }));
              return (
                <li key={`${h.ts}-${i}`}>
                  {actor && <span className="history-actor">{actor}</span>}
                  <b>{cleanText(h.verb)}</b>
                  <span className="history-preview">{preview}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
};
