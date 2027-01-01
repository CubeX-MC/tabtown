import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Canvas } from '@react-three/fiber';
import {
  MICRO_KINDS,
  MICRO_PAINT_COLORS,
  MICRO_PRESETS,
  MICRO_SURFACE_FINISHES,
  validateMicroGeometry,
  type MicroPart,
} from '../../packages/core/src/protocol/microGeometry';
import { SMALLVILLE_CATALOG, type SmallvilleTemplate } from '../../packages/core/src/protocol/smallvilleCatalog';
import { useTown } from '../app/context';
import { t } from '../i18n';
import { heightAt } from '../world/relief';
import { MicroGeometryMesh } from '../world/MicroGeometryMesh';
import { registerDialog } from './topDialog';

export function MicroSculptModal({ close }: { close: () => void }) {
  const town = useTown();
  const dialog = useRef<HTMLDialogElement>(null);
  const recipes = [t('金属奖杯'), t('石像'), t('桌灯'), t('公会旗帜')];
  const [revision, refresh] = useState(0);
  const [parts, setParts] = useState(MICRO_PRESETS.trophy_cup!.parts);
  const [index, select] = useState(0);
  const [name, setName] = useState('');
  const [portable, setPortable] = useState(true);
  const [catalogId, setCatalogId] = useState<string | undefined>(undefined);
  const [arena, setArena] = useState<string | undefined>(undefined);
  const [defaultState, setDefaultState] = useState('');
  const [error, setError] = useState('');
  const part = parts[index]!;
  const isEn = typeof document !== 'undefined' && document.documentElement.lang.startsWith('en');
  const update = (patch: Partial<MicroPart>) => setParts(parts.map((p, i) => i === index ? { ...p, ...patch } : p));
  const checked = validateMicroGeometry({ version: 1, parts });
  useEffect(() => {
    if (!dialog.current) return;
    dialog.current.showModal();
    return registerDialog(dialog.current);
  }, []);

  function pickSmallville(tpl: SmallvilleTemplate) {
    refresh((n) => n + 1);
    setParts(tpl.microGeo.parts);
    select(0);
    setName(isEn ? tpl.nameEn : tpl.nameZh);
    setPortable(tpl.portable);
    setCatalogId(tpl.id);
    setArena(tpl.arena);
    setDefaultState(tpl.defaultState);
  }

  function place() {
    if (!checked.ok) return;
    const { pos, rotY } = town.self;
    const x = pos.x + Math.sin(rotY) * 1.6, z = pos.z + Math.cos(rotY) * 1.6;
    const err = town.createArtifact({
      name: name.trim(),
      portable,
      accessRule: 'public',
      stateText: defaultState,
      ...(catalogId && { catalogId }),
      ...(arena && { arena }),
      microGeo: checked.value,
      pos: { x, y: heightAt(x, z), z },
    });
    if (err) setError(err);
    else close();
  }

  return createPortal(
    <dialog
      className="card micro-sculpt-dialog"
      ref={dialog}
      onCancel={close}
      aria-label={t('微雕物件')}
      style={{ width: 'min(94vw,520px)', maxHeight: '90dvh', overflow: 'auto', padding: 18, border: 0, borderRadius: 16 }}
    >
      <div style={{ display: 'grid', gap: 10 }}>
        <div className="row"><strong style={{ flex: 1 }}>{t('微雕物件')}</strong><button onClick={close}>{t('关闭')}</button></div>
        <div className="row wrap">
          {Object.entries(MICRO_PRESETS).map(([key, spec], i) => (
            <button key={key} onClick={() => { refresh((n) => n + 1); setParts(spec.parts); select(0); setName(recipes[i]!); setCatalogId(undefined); setArena(undefined); setDefaultState(''); }}>
              {recipes[i]}
            </button>
          ))}
        </div>
        <div style={{ display: 'grid', gap: 4 }}>
          <small style={{ opacity: 0.72 }}>{t('小镇互动设施（Smallville 目录）')}</small>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, maxHeight: 88, overflowY: 'auto' }}>
            {SMALLVILLE_CATALOG.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                aria-pressed={catalogId === tpl.id}
                style={{ fontSize: 11, padding: '3px 7px' }}
                onClick={() => pickSmallville(tpl)}
              >
                [{tpl.arena}] {isEn ? tpl.nameEn : tpl.nameZh}
              </button>
            ))}
          </div>
        </div>
        <div style={{ height: 156, background: '#e5dfd2', borderRadius: 12, overflow: 'hidden' }}>
          <Canvas frameloop="demand" camera={{ position: [1.45, 1.15, 2.55], fov: 36 }}>
            <ambientLight intensity={1.5} /><directionalLight position={[3, 5, 4]} intensity={2} />
            <group position={[0, -0.58, 0]}><MicroGeometryMesh spec={{ version: 1, parts }} /></group>
          </Canvas>
        </div>
        <div className="row wrap">
          <select aria-label={t('部件')} value={index} onChange={(e) => select(+e.target.value)}>
            {parts.map((p, i) => <option key={i} value={i}>{i + 1} / {parts.length} · {p.kind}</option>)}
          </select>
          <select aria-label={t('形状')} value={part.kind} onChange={(e) => update({ kind: e.target.value as MicroPart['kind'] })}>
            {MICRO_KINDS.map((k) => <option key={k}>{k}</option>)}
          </select>
          <button disabled={parts.length >= 12} onClick={() => { setParts([...parts, part]); select(parts.length); }}>{t('添加部件')}</button>
          <button disabled={parts.length === 1} onClick={() => { refresh((n) => n + 1); setParts(parts.filter((_, i) => i !== index)); select(0); }}>{t('移除部件')}</button>
        </div>
        {(['pos', 'rot', 'scale'] as const).map((field, row) => (
          <div key={field} style={{ display: 'grid', gridTemplateColumns: '76px repeat(3,minmax(0,1fr))', gap: 6, alignItems: 'center' }}>
            {[t('位置 (m)'), t('旋转 (rad)'), t('尺寸 (m)')][row]}
            {part[field].map((v, i) => {
              const max = field === 'rot' ? 3.141 : field === 'scale' ? 1.4 : i === 1 ? 1.5 : 0.75;
              const min = field === 'scale' ? 0.04 : field === 'pos' && i === 1 ? 0 : -max;
              return (
                <label key={revision + '-' + index + '-' + i}>
                  {'XYZ'[i]}{' '}
                  <input
                    type="number"
                    step=".001"
                    style={{ width: '100%' }}
                    min={min}
                    max={max}
                    defaultValue={v}
                    onBlur={(e) => { e.target.value = String(v); }}
                    onChange={(e) => {
                      if (!Number.isFinite(e.target.valueAsNumber)) return;
                      const vector = [...part[field]];
                      vector[i] = Math.min(max, Math.max(min, +e.target.value));
                      update({ [field]: vector });
                    }}
                  />
                </label>
              );
            })}
          </div>
        ))}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(16,1fr)', gap: 4 }}>
          {MICRO_PAINT_COLORS.map((p) => (
            <button
              key={p.id}
              aria-label={p.name}
              title={p.name}
              onClick={() => update({ color: p.id })}
              style={{ padding: 0, aspectRatio: '1', background: p.hex, borderRadius: 5, outline: part.color === p.id ? '2px solid #47382f' : undefined }}
            />
          ))}
        </div>
        <div className="row wrap">
          <select aria-label={t('材质')} value={part.finish} onChange={(e) => update({ finish: +e.target.value })}>
            {MICRO_SURFACE_FINISHES.map((f, i) => <option value={i} key={f}>{f}</option>)}
          </select>
          <input placeholder={t('物件名')} maxLength={32} value={name} onChange={(e) => setName(e.target.value)} />
          <label><input type="checkbox" checked={portable} onChange={(e) => setPortable(e.target.checked)} />{t('可携带')}</label>
        </div>
        {(!checked.ok || error) && <small role="alert">{checked.ok ? error : t('请检查部件边界或数据大小')}</small>}
        <button disabled={!checked.ok || !name.trim()} onClick={place}>{t('放置')}</button>
      </div>
    </dialog>,
    document.body,
  );
}
