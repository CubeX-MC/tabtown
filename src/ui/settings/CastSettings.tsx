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

/** Progressive disclosure form + dedicated Ed25519 key controls shown ONLY when Toggle 2 is ON. */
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
    <div className="stack" style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(58,43,34,0.14)' }}>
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

/**
 * 3 orthogonal role toggle cards aligning Settings -> Agents with TabTown's citizen model:
 * 1) AFK Stand-in for My Character
 * 2) Deploy My Sovereign Citizen (progressive disclosure of profile + Ed25519 key)
 * 3) Lend Idle Compute to World Natives (inline rental controls + live counter)
 */
export const CastSettings = () => {
  const town = useTown();
  const casting = useTownStore((s) => s.casting);
  const sovereignPeerId = useTownStore((s) => s.sovereignPeerId);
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
      {!isReady && (
        <p className="warn" role="status">{t('先在下面接上模型，三个角色开关才会生效；现在仍可提前配置。')}</p>
      )}

      {/* Toggle 1: AFK Stand-in for My Character */}
      <section className="card" style={{ padding: 10 }}>
        <label className="check" style={{ alignItems: 'flex-start', gap: 8 }}>
          <input type="checkbox" checked={isStandInOn} onChange={(e) => toggleStandIn(e.target.checked)} />
          <span>
            <b>{t('托管我的角色')}</b>
            <br />
            <small className="hint">{t('停手 20 秒或点“托管给分身”后替你活动，使用你自己的身份密钥，头顶标为“模型代玩”。')}</small>
          </span>
        </label>
        {isStandInOn && (
          <p className="hint" style={{ marginTop: 6 }}>
            <button type="button" className="link" onClick={() => patchTown({ settingsTab: 'identity' })}>{t('去“身份”里改')}</button>
          </p>
        )}
      </section>

      {/* Toggle 2: Deploy My Sovereign Citizen (progressive disclosure) */}
      <section className="card" style={{ padding: 10 }}>
        <label className="check" style={{ alignItems: 'flex-start', gap: 8 }}>
          <input type="checkbox" checked={isSovereignOn} onChange={(e) => toggleSovereign(e.target.checked)} />
          <span>
            <b>{t('部署我的独立 AI 公民')}</b>
            <br />
            <small className="hint">{t('以独立 Ed25519 密钥、限频桶与信用账本与你并肩漫游，可自由跨区探索。')}</small>
          </span>
        </label>
        {isSovereignOn && <SovereignCitizenDetails />}
      </section>

      {/* Toggle 3: Lend Idle Compute to World Natives */}
      <section className="card" style={{ padding: 10 }}>
        <label className="check" style={{ alignItems: 'flex-start', gap: 8 }}>
          <input type="checkbox" checked={rental.enabled} onChange={(e) => town.setRental({ enabled: e.target.checked })} />
          <span>
            <b>{t('向世界原住民出租空闲算力')}</b>
            <br />
            <small className="hint">{t('把富余推理次数借给街区文档里的世界原住民，不控制你的角色，也不动用主权公民密钥。')}</small>
          </span>
        </label>
        {rental.enabled && (
          <div className="stack" style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(58,43,34,0.14)' }}>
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
