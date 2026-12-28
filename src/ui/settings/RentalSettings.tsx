import { useState, type FormEvent } from 'react';
import type { NativeDraft } from '../../app/natives';
import { useTown } from '../../app/context';
import { MAX_TICKS_PER_HOUR } from '../../state/rental';
import { patchTown, showToast, useTownStore } from '../../state/useTownStore';
import type { RentalPricingMode, RentalScope } from '../../../packages/core/src/protocol/v2_2';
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
const EMPTY_DRAFT: NativeDraft = { name: '', temperament: '', values: '', goal: '', ticks: 10 };

/** 实时看板：正在驱动谁、做了多少、换回什么 */
const Dashboard = () => {
  const stats = useTownStore((s) => s.rentalStats);
  const natives = useTownStore((s) => s.natives);
  const hosted = stats.hosted.map((id) => natives.find((n) => n.nativeId === id)?.genesisCore.name ?? id.slice(7, 13));
  return (
    <dl className="facts" data-testid="rental-dashboard">
      <dt>{t('正在托管')}</dt><dd>{hosted.length ? hosted.join('、') : t('暂无')}</dd>
      <dt>{t('已执行')}</dt><dd>{t('{0} 次（近一小时 {1} 次）', stats.ticks, stats.ticksThisHour)}</dd>
      <dt>{t('核销回报')}</dt><dd>{stats.redeemed}</dd>
      <dt>{t('外部见证')}</dt><dd>{stats.witnessed}</dd>
      {stats.lastError && <><dt>{t('最近一次失败')}</dt><dd><code>{stats.lastError}</code></dd></>}
    </dl>
  );
};

/** 单人唤生：附上自己签的推理券，任何宿主都可以凭执行收据向你兑现 */
const BirthForm = () => {
  const town = useTown();
  const [draft, setDraft] = useState<NativeDraft>(EMPTY_DRAFT);
  const set = (patch: Partial<NativeDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const problem = town.foundNative(draft);
    showToast(problem ?? t('一位原住民在这里醒来了'));
    if (!problem) setDraft(EMPTY_DRAFT);
  };
  const gather = () => showToast(town.gatherNative(draft) ?? t('已向圈里的两位邻居发出邀请'));
  return (
    <form className="stack" onSubmit={submit}>
      <label>{t('名字')}<input value={draft.name} maxLength={24} onChange={(e) => set({ name: e.target.value })} /></label>
      <label>{t('气质')}<input value={draft.temperament} maxLength={160} onChange={(e) => set({ temperament: e.target.value })} /></label>
      <label>{t('信念与准则（分号隔开，最多 4 条）')}<input value={draft.values} maxLength={320} onChange={(e) => set({ values: e.target.value })} /></label>
      <label>{t('长期目标')}<input value={draft.goal} maxLength={120} onChange={(e) => set({ goal: e.target.value })} /></label>
      <label>{t('附赠的推理次数')}<input type="number" min={1} max={100} value={draft.ticks} onChange={(e) => set({ ticks: Number(e.target.value) })} /></label>
      <div className="row wrap">
        <button type="submit" disabled={!draft.name.trim() || !draft.temperament.trim()}>{t('唤生原住民')}</button>
        <button type="button" disabled={!draft.name.trim() || !draft.temperament.trim()} onClick={gather}>{t('三人共鸣唤生')}</button>
      </div>
      <p className="hint">{t('三人共鸣不用附赠推理券：先用建造菜单放下“原住民摇篮”并一起点亮，再和两位邻居站进圈里。')}</p>
      <p className="hint">{t('出生后，名字、气质与准则永远不能改。')}</p>
    </form>
  );
};

export const RentalSettings = () => {
  const town = useTown();
  const rental = useTownStore((s) => s.rental);
  const isModelReady = useTownStore((s) => s.engine.tier > 0 && s.engine.state === 'ready');
  return (
    <>
      <h3>{t('你可以同时是三种角色')}</h3>
      <dl className="facts">
        <dt>{t('人类漫游者')}</dt><dd>{t('一直都是')}</dd>
        <dt>{t('部署自己的智能体')}</dt>
        <dd><button type="button" className="link" onClick={() => patchTown({ settingsTab: 'ai' })}>{t('去“智能体”里设置')}</button></dd>
        <dt>{t('出租闲置算力')}</dt>
        <dd><label className="row"><input type="checkbox" checked={rental.enabled} onChange={(e) => town.setRental({ enabled: e.target.checked })} />{rental.enabled ? t('已开启') : t('未开启')}</label></dd>
      </dl>
      {!isModelReady && <p className="hint">{t('先到“智能体”里接上模型，才会接单。没有模型时不会有人编造原住民的言行。')}</p>}
      {rental.enabled && (
        <>
          <h3>{t('服务范围')}</h3>
          <div className="options" role="radiogroup" aria-label={t('服务范围')}>
            {SCOPES.map(({ id, name, detail }) => (
              <button key={id} type="button" role="radio" aria-checked={rental.scope === id} onClick={() => town.setRental({ scope: id })}><b>{name}</b><small>{detail}</small></button>
            ))}
          </div>
          <h3>{t('回报方式')}</h3>
          <div className="options" role="radiogroup" aria-label={t('回报方式')}>
            {PRICING.map(({ id, name, detail }) => (
              <button key={id} type="button" role="radio" aria-checked={rental.pricingMode === id} onClick={() => town.setRental({ pricingMode: id })}><b>{name}</b><small>{detail}</small></button>
            ))}
          </div>
          <label>{t('每小时最多推理次数')}
            <input type="number" min={1} max={MAX_TICKS_PER_HOUR} value={rental.maxTicksPerHour} onChange={(e) => town.setRental({ maxTicksPerHour: Number(e.target.value) })} />
          </label>
          <Dashboard />
        </>
      )}
      <h3>{t('唤生一位世界原住民')}</h3>
      <BirthForm />
    </>
  );
};
