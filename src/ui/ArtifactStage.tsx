import { useEffect, useState } from 'react';
import { gardenStateAt, getSmallvilleTemplate, inferActivityKind } from '../../packages/core/src/protocol/smallvilleCatalog';
import { canPocketArtifact, resolveArtifactPhysics } from '../../packages/core/src/protocol/physics';
import { evaluateGramophoneState } from '../../packages/core/src/protocol/stations';
import { artifactTitle, humanArtifactState, mutateHint } from '../app/artifactCopy';
import { useTown } from '../app/context';
import { dismantleArtifactWithConfirm, repairArtifactWithFeedback } from '../app/interact';
import { lang, t } from '../i18n';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import type { SemanticArtifact } from '../types/protocol';
import {
  decideArtifactStageKey,
  findAnyRepairMaterial,
  findPeerHaul,
  isArtifactDamaged,
  isArtifactOwner,
  isArtifactStageInputElement,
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

export const ArtifactStage = ({ artifact }: { artifact: SemanticArtifact }) => {
  const town = useTown();
  const [verb, setVerb] = useState('');
  const [nextState, setNextState] = useState('');
  const [pulse, setPulse] = useState(0);
  const inv = useTownStore((s) => s.inventory);
  const activeHauls = useTownStore((s) => s.activeHauls);
  const tpl = getSmallvilleTemplate(artifact.catalogId);
  const isStation = artifact.station?.kind === 'smelter' || artifact.station?.kind === 'workbench' || artifact.catalogId === 'cooking_stove' || artifact.catalogId === 'craft_workbench';
  const [showNotes, setShowNotes] = useState(!tpl && !isStation);
  const [notesOpen, setNotesOpen] = useState(false);
  const canEdit = artifact.accessRule === 'public' || artifact.holderPeerId === town.peerId;
  const live = humanArtifactState(artifact);
  const display = artifact.catalogId === 'garden_bed'
    ? gardenStateAt(artifact.stateText, artifact.lastMutatedAt, Date.now())
    : artifact.stateText;
  const kind = inferActivityKind(display, artifact.catalogId);
  const title = artifactTitle(artifact);
  const note = artifact.catalogId ? NOTES[artifact.catalogId] : undefined;
  const physics = resolveArtifactPhysics(artifact);
  const repairItem = findAnyRepairMaterial(inv);
  const damaged = isArtifactDamaged(artifact);
  const canRepair = damaged && !!repairItem;
  const mine = isArtifactOwner(artifact, town.peerId);
  const peerHaul = findPeerHaul(activeHauls, artifact.artifactId, town.peerId);
  const pocketable = canPocketArtifact(artifact);
  const gramophone = artifact.station?.kind === 'gramophone' ? artifact.station.gramophone : null;
  const gramDisc = gramophone?.disc ?? null;
  const gramPlaying = gramophone ? evaluateGramophoneState(gramophone, Date.now()).isPlaying : false;

  const act = (action: string, state: string) => {
    const err = town.mutateArtifact(artifact.artifactId, action, state);
    if (err) showToast(mutateHint(err));
    else setPulse((n) => n + 1);
  };

  const runPrimary = (): boolean => {
    if (artifact.propKind === 'lamp') {
      const err = town.toggleLamp(artifact.artifactId);
      if (err) showToast(err);
      return true;
    }
    if (artifact.propKind === 'fountain') {
      const err = town.wishAtFountain(artifact.artifactId);
      if (err) showToast(err);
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
  const hasPrimary = artifact.propKind === 'lamp'
    || artifact.propKind === 'fountain'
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
    if (err) showToast(err);
    else patchTown({ inspectedArtifactId: null });
  };

  const runRepair = () => {
    if (canRepair && repairItem) repairArtifactWithFeedback(town, artifact, repairItem);
  };

  const runDismantle = () => {
    if (!mine) return;
    if (dismantleArtifactWithConfirm(town, artifact)) {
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
    if (err) showToast(err);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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
          runDismantle();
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
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <section className="card actor-card inspector artifact-stage" aria-label={title}>
      <header className="station-panel-head">
        <span className="inspector-title"><strong>{title}</strong></span>
        <button type="button" className="panel-close-btn" onClick={() => patchTown({ inspectedArtifactId: null })} aria-label={t('关闭')}>
          <span className="close-x" aria-hidden="true">×</span>
          <kbd>Esc</kbd>
        </button>
      </header>
      {isStation && (
        <button type="button" className="link" onClick={() => setNotesOpen(!notesOpen)}>{notesOpen ? t('收起说明') : t('笔记 / 扮演状态')}</button>
      )}
      {(!isStation || notesOpen) && <div key={pulse} className={`artifact-scene kind-${kind}${pulse ? ' live' : ''}`} aria-hidden="true"><i /><i /><i /></div>}
      {(!isStation || notesOpen) && <p className="artifact-now">{live}</p>}
      {canEdit && <StationModal artifact={artifact} />}
      {artifact.lastActorName && <p className="hint">{t('最近使用：{0}', artifact.lastActorName)}</p>}
      {!canEdit && <p className="hint">{t('这件东西现在不让你动')}</p>}
      <p className="hint">{t('质量 {0} kg', Math.round(physics.massKg))} · {t('耐久 {0} / {1}', Math.round(physics.durability), Math.round(physics.maxDurability))}</p>
      {artifact.propKind === 'lamp' && (
        <div className="artifact-actions">
          <button type="button" onClick={runPrimary}>
            <kbd>E</kbd>{artifact.activityKind === 'off' || artifact.stateText === 'off' ? t('点亮路灯') : t('熄灭路灯')}
          </button>
        </div>
      )}
      {artifact.propKind === 'fountain' && (
        <div className="artifact-actions">
          <button type="button" onClick={runPrimary}>
            <kbd>E</kbd>{t('向喷泉许愿')}
          </button>
        </div>
      )}
      {artifact.propKind === 'bench' && (
        <div className="artifact-actions">
          <button type="button" onClick={runPrimary}>
            <kbd>E</kbd>{t('坐下')}
          </button>
        </div>
      )}
      {gramophone && (
        <div className="artifact-actions">
          <p className="hint">{gramDisc ? t('当前唱片：{0}', gramDisc.title) : t('空置 · 手持黑胶唱片按 E 播放')}</p>
          {gramDisc && (
            <>
              <button type="button" onClick={runPrimary}><kbd>E</kbd>{gramPlaying ? t('暂停') : t('播放')}</button>
              <button type="button" onClick={() => { const hasSpace = useTownStore.getState().inventory.slots.some((s) => s === null); const err = town.gramophoneEject(artifact.artifactId); if (err) showToast(err); else if (hasSpace) showToast(t('⏏ 已弹出唱片：《{0}》', gramDisc.title)); }}>{t('取出唱片')}</button>
              <button type="button" onClick={() => { const err = town.restoreRelic(gramDisc.id, false); if (err) showToast(err); else showToast(t('已拂去灰尘，状态恢复全新')); }}>{t('擦拭除尘')}</button>
            </>
          )}
        </div>
      )}
      <div className="artifact-actions">
        <button type="button" onClick={runHaul}>
          <kbd>G</kbd>{peerHaul ? t('搭把手合搬') : pocketable ? t('拾取') : t('搬运 / 推动')}
        </button>
        {canRepair && (
          <button type="button" onClick={runRepair}>
            <kbd>R</kbd>{t('修复')}
          </button>
        )}
        <button type="button" onClick={runDamage}><kbd>K</kbd>{t('敲击 / 破坏')}</button>
        {mine && <button type="button" onClick={runDismantle}><kbd>Del</kbd>{t('拆除')}</button>}
        {!mine && <button type="button" onClick={runHide}><kbd>H</kbd>{t('本地隐藏')}</button>}
      </div>
      {artifact.catalogId === 'ballot_box' && <BallotBoxSection />}
      {canEdit && artifact.catalogId === 'upright_piano' && <PianoKeys onPhrase={(phrase) => act('play', phrase)} />}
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
        <ul className="mind-stream">
          {[...artifact.historyTail].reverse().slice(0, 3).map((h, i) => (
            <li key={`${h.ts}-${i}`}><b>{h.verb}</b><p>{humanArtifactState({ ...artifact, stateText: h.statePreview, lastMutatedAt: 0 })}</p></li>
          ))}
        </ul>
      )}
    </section>
  );
};
