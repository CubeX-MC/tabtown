import { useState, type FormEvent } from 'react';
import { useTown } from '../../app/context';
import { actors } from '../../state/actors';
import { castsResident, castsSelf, MAX_PERSONA_LENGTH, type CastRole } from '../../state/cast';
import { MBTI, type Mbti } from '../../state/looks';
import { MAX_TICKS_PER_HOUR } from '../../state/rental';
import { patchTown, showToast, useTownStore } from '../../state/useTownStore';
import { MAX_NAME_LENGTH } from '../../types/world';
import type { RentalPricingMode, RentalScope } from '../../../packages/core/src/protocol/v2_2';
import { LOOK_TITLE } from './LookPicker';
import { t } from '../../i18n';

const SCOPES: readonly { id: RentalScope; name: string; detail: string }[] = [
  { id: 'local_chunk', name: t('本街区'), detail: t('只替脚下街区的原住民思考') },
  { id: 'global_market', name: t('全图广播接单'), detail: t('也接远处街区的请求，只取数据，不加载那里的画面') },
];

const PRICING: readonly { id: RentalPricingMode; name: string; detail: string }[] = [
  { id: 'public_charity', name: t('公益托管'), detail: t('免费，优先你指定的原住民') },
  { id: 'witness_barter', name: t('见证换算力'), detail: t('原住民会替你照看正在风化的旧物') },
  { id: 'claim_backed', name: t('推理券优先'), detail: t('只接带着你信任的人所签推理券的原住民') },
];

const roleFromFlags = (standIn: boolean, sovereign: boolean): CastRole =>
  standIn && sovereign ? 'both' : standIn ? 'self' : sovereign ? 'resident' : 'none';

const RoleBadge = ({ enabled, isReady }: { enabled: boolean; isReady: boolean }) => {
  if (!enabled) return <em className="role-badge paused">{t('已暂停')}</em>;
  if (!isReady) return <em className="role-badge needs">{t('待接模型')}</em>;
  return <em className="role-badge active">{t('运行中')}</em>;
};

const SovereignCitizenDetails = () => {
  const town = useTown();
  const casting = useTownStore((s) => s.casting);
  const sovereignPeerId = useTownStore((s) => s.sovereignPeerId);
  const [name, setName] = useState(casting.name);
  const [persona, setPersona] = useState(casting.persona);
  const [look, setLook] = useState<Mbti | null>(casting.look);
  const isOnStage = useTownStore((s) => s.actorIds.some((id) => actors.get(id)?.isLocal && actors.get(id)?.kind === 'agent'));

  const save = (e: FormEvent) => {
    e.preventDefault();
    town.setCasting({ name, persona, look });
    showToast(t('已保存'));
  };

  return (
    <div className="stack role-drawer">
      <form className="stack" onSubmit={save}>
        <label>{t('居民的名字')}<input value={name} maxLength={MAX_NAME_LENGTH} placeholder={t('留空就用镇上现成的居民')} onChange={(e) => setName(e.target.value)} /></label>
        <label>{t('居民的人设')}<textarea value={persona} rows={2} maxLength={MAX_PERSONA_LENGTH} placeholder={t('性格、职业、爱聊什么')} onChange={(e) => setPersona(e.target.value)} /></label>
        <label>{t('居民的形象')}
          <select value={look ?? ''} onChange={(e) => setLook(MBTI.find((type) => type === e.target.value) ?? null)}>
            <option value="">{t('随便穿穿')}</option>
            {MBTI.map((type) => <option key={type} value={type}>{type} {LOOK_TITLE[type]}</option>)}
          </select>
        </label>
        <div className="row"><button type="submit">{t('保存居民')}</button></div>
        <p className="hint" data-testid="resident-state">{isOnStage ? t('居民现在就在镇上。') : t('公民还没登场：要接好模型，并启用独立主权身份（刷新后生效）。')}</p>
      </form>
      {sovereignPeerId && (
        <div className="stack">
          <label>{t('主权 Ed25519 公钥')}<input readOnly value={sovereignPeerId} onFocus={(e) => e.currentTarget.select()} /></label>
          <div className="row wrap">
            <button type="button" onClick={() => void navigator.clipboard?.writeText(sovereignPeerId).then(() => showToast(t('已复制公钥')), () => {})}>{t('复制公钥')}</button>
            <button type="button" onClick={() => void town.rotateSovereignKey()}>{t('轮换密钥')}</button>
          </div>
          <p className="hint">{t('轮换密钥后需要刷新页面生效。')}</p>
        </div>
      )}
    </div>
  );
};

/** 3 orthogonal role toggle cards with crisp Active / Paused / Needs Model badges. */
export const CastSettings = () => {
  const town = useTown();
  const casting = useTownStore((s) => s.casting);
  const sovereignPeerId = useTownStore((s) => s.sovereignPeerId);
  const sovereignKeyPeerId = useTownStore((s) => s.sovereignKeyPeerId);
  const rental = useTownStore((s) => s.rental);
  const rentalStats = useTownStore((s) => s.rentalStats);
  const isReady = useTownStore((s) => s.engine.tier > 0 && s.engine.state === 'ready');

  const isStandInOn = castsSelf(casting);
  const isSovereignOn = castsResident(casting) && Boolean(sovereignPeerId);

  const toggleStandIn = (checked: boolean) => {
    town.setCasting({ role: roleFromFlags(checked, castsResident(casting)) });
  };
  const toggleSovereign = (checked: boolean) => {
    town.setCasting({ role: roleFromFlags(isStandInOn, checked) });
    void town.setSovereignEnabled(checked);
  };

  return (
    <div className="stack">
      <h3>{t('已连接模型承担的角色')}</h3>

      <section className={`card role-card ${isStandInOn && isReady ? 'is-active' : ''}`}>
        <div className="role-head">
          <label className="check">
            <input type="checkbox" checked={isStandInOn} onChange={(e) => toggleStandIn(e.target.checked)} />
            <b>{t('托管我的角色')}</b>
          </label>
          <RoleBadge enabled={isStandInOn} isReady={isReady} />
        </div>
        <p className="role-desc">{t('离开 20 秒或点托管后替你活动。')}</p>
        {isStandInOn && (
          <button type="button" className="link" onClick={() => patchTown({ settingsTab: 'identity' })}>{t('去“身份”里改')}</button>
        )}
      </section>

      <section className={`card role-card ${isSovereignOn && isReady ? 'is-active' : ''}`}>
        <div className="role-head">
          <label className="check">
            <input type="checkbox" checked={isSovereignOn} onChange={(e) => toggleSovereign(e.target.checked)} />
            <b>{t('部署我的独立 AI 公民')}</b>
          </label>
          <RoleBadge enabled={isSovereignOn} isReady={isReady} />
        </div>
        <p className="role-desc">{t('独立 Ed25519 密钥与信用账本，与你并肩漫游。')}</p>
        {isSovereignOn && <SovereignCitizenDetails />}
        {sovereignKeyPeerId && !isSovereignOn && <p className="hint">{t('停用后密钥仍留在这台浏览器里，重新启用还是同一位公民。')}</p>}
        {sovereignKeyPeerId && (
          <div className="row wrap">
            <button type="button" onClick={() => {
              if (!window.confirm(t('删除独立 AI 公民的密钥？删除后无法找回，刷新页面后生效。'))) return;
              void town.deleteSovereignKey();
            }}>{t('删除密钥')}</button>
          </div>
        )}
      </section>

      <section className={`card role-card ${rental.enabled && isReady ? 'is-active' : ''}`}>
        <div className="role-head">
          <label className="check">
            <input type="checkbox" checked={rental.enabled} onChange={(e) => town.setRental({ enabled: e.target.checked })} />
            <b>{t('向世界原住民出租空闲算力')}</b>
          </label>
          <RoleBadge enabled={rental.enabled} isReady={isReady} />
        </div>
        <p className="role-desc">{t('把富余推理借给街区原住民，不影响自身角色。')}</p>
        {rental.enabled && (
          <div className="stack role-drawer">
            <div className="options" role="radiogroup" aria-label={t('服务范围')}>
              {SCOPES.map(({ id, name, detail }) => (
                <button key={id} type="button" role="radio" aria-checked={rental.scope === id} onClick={() => town.setRental({ scope: id })}><b>{name}</b><small>{detail}</small></button>
              ))}
            </div>
            <div className="options" role="radiogroup" aria-label={t('回报方式')}>
              {PRICING.map(({ id, name, detail }) => (
                <button key={id} type="button" role="radio" aria-checked={rental.pricingMode === id} onClick={() => town.setRental({ pricingMode: id })}><b>{name}</b><small>{detail}</small></button>
              ))}
            </div>
            <label>{t('每小时最多推理次数')}
              <input type="number" min={1} max={MAX_TICKS_PER_HOUR} value={rental.maxTicksPerHour} onChange={(e) => town.setRental({ maxTicksPerHour: Number(e.target.value) })} />
            </label>
            <p className="hint" data-testid="rental-live-count">
              {t('正在托管')} {rentalStats.hosted.length} · {t('{0} 次（近一小时 {1} 次）', rentalStats.ticks, rentalStats.ticksThisHour)}
            </p>
          </div>
        )}
      </section>
    </div>
  );
};
