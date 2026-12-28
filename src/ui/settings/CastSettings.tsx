import { useState, type FormEvent } from 'react';
import { useTown } from '../../app/context';
import { actors } from '../../state/actors';
import { castsResident, castsSelf, MAX_PERSONA_LENGTH, type CastRole } from '../../state/cast';
import { MBTI, type Mbti } from '../../state/looks';
import { patchTown, showToast, useTownStore } from '../../state/useTownStore';
import { MAX_NAME_LENGTH } from '../../types/world';
import { LOOK_TITLE } from './LookPicker';
import { t } from '../../i18n';

const ROLES: readonly { id: CastRole; name: string; detail: string }[] = [
  { id: 'resident', name: t('一位临时居民'), detail: t('你还是你自己，模型另外扮演一个人。人少时登场，人多或你离开时退场') },
  { id: 'self', name: t('我自己的角色'), detail: t('模型用你的名字和形象走动、说话。你一动手就收回，停手 20 秒后它接着来') },
  { id: 'both', name: t('两个都要'), detail: t('自己的角色交给模型，再带一位临时居民') },
  { id: 'none', name: t('都不扮演'), detail: t('模型不露面。点“托管给分身”时仍会替你活动') },
];

/** 临时居民的名字、人设与形象；留空就用镇上现成的 */
const ResidentForm = () => {
  const town = useTown();
  const casting = useTownStore((s) => s.casting);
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
      <p className="hint" data-testid="resident-state">{isOnStage ? t('居民现在就在镇上。') : t('居民还没登场：要接好模型，并且附近不到 3 个人。')}</p>
    </form>
  );
};

/** 接上的模型来扮演谁；选择只存在这台设备上 */
export const CastSettings = () => {
  const town = useTown();
  const casting = useTownStore((s) => s.casting);
  const sovereignPeerId = useTownStore((s) => s.sovereignPeerId);
  const isReady = useTownStore((s) => s.engine.tier > 0 && s.engine.state === 'ready');
  return (
    <>
      <h3>{t('模型来扮演谁')}</h3>
      {!isReady && <p className="hint">{t('先在下面接上模型，选择才会生效。没有模型时不会有人冒充居民。')}</p>}
      <div className="options" role="radiogroup" aria-label={t('模型来扮演谁')}>
        {ROLES.map(({ id, name, detail }) => (
          <button key={id} type="button" role="radio" aria-checked={casting.role === id} onClick={() => town.setCasting({ role: id })}><b>{name}</b><small>{detail}</small></button>
        ))}
      </div>
      {castsSelf(casting) && (
        <p className="hint">{t('代玩时的人设与名字用你自己的，')}<button type="button" className="link" onClick={() => patchTown({ settingsTab: 'identity' })}>{t('去“身份”里改')}</button></p>
      )}
      {castsResident(casting) && <ResidentForm />}
      <h3>{t('主权 AI 独立身份')}</h3>
      <p className="hint">{t('开启后，你的托管 AI 居民将拥有独立的 Ed25519 密钥、限频桶与信用账本，不受补位退场限制并可自由跨区探索（刷新后生效）。')}</p>
      <div className="row wrap">
        <button type="button" onClick={() => void town.setSovereignEnabled(!sovereignPeerId)}>
          {sovereignPeerId ? t('切回临时居民身份') : t('启用独立主权身份')}
        </button>
        {sovereignPeerId && (
          <button type="button" onClick={() => void town.rotateSovereignKey()}>{t('轮换密钥')}</button>
        )}
      </div>
      {sovereignPeerId && <p className="peer-id"><code>{sovereignPeerId}</code></p>}
      <p className="hint">{t('别人能看出区别：临时居民标为“临时居民”，你的角色由模型操作时标为“模型代玩”。没关掉迷雾的人要先猜再揭晓。')}</p>
    </>
  );
};
