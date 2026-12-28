import { useEffect, useState } from 'react';
import { useTown } from '../app/context';
import { interact } from '../app/interact';
import { stageOf, STAGE_LABEL } from '../state/decay';
import { MAX_HEARTS } from '../state/pose';
import { patchTown, useTownStore } from '../state/useTownStore';
import { PREFABS } from '../types/world';
import { regionName } from '../world/biomes';
import { VOXEL_PALETTE } from '../world/voxel';

/** 鼠标锁定时的准星，以及此刻左右键各做什么 */
export const Crosshair = () => {
  const isLocked = useTownStore((s) => s.isLocked);
  const isMasonry = useTownStore((s) => s.isBuilding && s.buildPrefab === 'voxel');
  const isBuilding = useTownStore((s) => s.isBuilding);
  const isSparring = useTownStore((s) => s.hearts !== null);
  if (!isLocked) return null;
  const hint = isMasonry ? '左键拆 · 右键搭 · 滚轮换材质' : isBuilding ? '点击摆放' : isSparring ? '左键出拳' : '';
  return (
    <>
      <i className="crosshair" aria-hidden="true" />
      <p className="lock-hint">{hint && <b>{hint}</b>}<span>Esc 松开鼠标 · V 切换视角</span></p>
    </>
  );
};

/** 锁定鼠标搭方块时显示的材质栏，数字键或滚轮选择 */
export const Hotbar = () => {
  const isShown = useTownStore((s) => s.isLocked && s.isBuilding && s.buildPrefab === 'voxel');
  const material = useTownStore((s) => s.buildMaterial);
  const blocks = useTownStore((s) => s.blocks);
  if (!isShown) return null;
  return (
    <div className="hotbar card" aria-label="材质">
      {VOXEL_PALETTE.slice(1).map((spec, i) => (
        <span key={spec.name} className={material === i + 1 ? 'slot active' : 'slot'} style={{ background: spec.color }} title={spec.name}>{i < 9 && <small>{i + 1}</small>}</span>
      ))}
      <b>{blocks}</b>
    </div>
  );
};

export const Hearts = () => {
  const hearts = useTownStore((s) => s.hearts);
  const challenger = useTownStore((s) => s.challenger);
  const town = useTown();
  if (hearts === null) {
    return challenger ? <button type="button" className="challenge" onClick={town.spar.toggle}><kbd>F</kbd> {challenger} 想切磋，应战</button> : null;
  }
  return (
    <div className="hearts" role="meter" aria-label="体力" aria-valuemin={0} aria-valuemax={MAX_HEARTS} aria-valuenow={hearts}>
      {Array.from({ length: MAX_HEARTS }, (_, i) => <i key={i} className={i < hearts ? 'full' : ''} />)}
    </div>
  );
};

const REGION_MS = 3_600;
/** 走进新的地域时，报一次地名 */
export const RegionTitle = () => {
  const name = useTownStore((s) => regionName(s.chunk));
  const [shown, setShown] = useState('');
  useEffect(() => {
    setShown(name);
    const timer = setTimeout(() => setShown(''), REGION_MS);
    return () => clearTimeout(timer);
  }, [name]);
  return shown ? <p key={shown} className="region-title" role="status">{shown}</p> : null;
};

const NEARBY_LABEL = {
  bulletin: '看公告板', library: '进图书馆', portal: '用传送门', gate: '穿过传送门', landmark: '看看里面', bell: '敲响钟楼', turing: '玩图灵摊位', notebox: '玩音符盒',
  seat: '坐下', sign: '改写告示牌',
} as const;

export const NearbyPrompt = () => {
  const town = useTown();
  const nearby = useTownStore((s) => s.nearby);
  const ruin = useTownStore((s) => (s.nearby === 'ruin' ? s.props.find((p) => p.id === s.nearbyId) : undefined));
  if (!nearby || (nearby === 'ruin' && !ruin)) return null;
  const stage = ruin && stageOf(ruin);
  return (
    <button type="button" className="nearby primary" onClick={() => interact(town)}>
      <kbd>E</kbd> {ruin && stage
        ? <>{stage === 'forgotten' ? '考古复原' : '铭记'}：{ruin.label || PREFABS[ruin.prefabId].name}{stage === 'phantom' ? '，正在从集体记忆中淡出' : `（${STAGE_LABEL[stage]}）`}</>
        : NEARBY_LABEL[nearby as keyof typeof NEARBY_LABEL]}
    </button>
  );
};

/** 触屏上的跳与蹲；仅在触屏设备显示（见 CSS） */
export const TouchActions = () => {
  const town = useTown();
  const [isCrouching, setCrouching] = useState(false);
  const toggleCrouch = () => {
    town.body.controls.isCrouching = !isCrouching;
    setCrouching(!isCrouching);
  };
  return (
    <div className="touch-actions">
      <button type="button" onClick={town.body.jump}>跳</button>
      <button type="button" aria-pressed={isCrouching} onClick={toggleCrouch}>蹲</button>
      <button type="button" onClick={() => patchTown((s) => ({ isFirstPerson: !s.isFirstPerson }))}>视角</button>
    </div>
  );
};
