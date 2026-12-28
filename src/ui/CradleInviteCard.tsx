import { useTown } from '../app/context';
import { actors } from '../state/actors';
import { useTownStore } from '../state/useTownStore';
import { t } from '../i18n';

/** 三人共鸣唤生的邀请：把要签的内容完整摆出来，点了同意才签 */
export const CradleInviteCard = () => {
  const town = useTown();
  const invite = useTownStore((s) => s.cradleInvite);
  if (!invite) return null;
  const { genesisCore: core, initialGoal, from } = invite;
  const sender = [...actors.values()].find((a) => a.ownerPeerId === from && a.kind !== 'sprite')?.name ?? from.slice(0, 8);
  return (
    <section className="card cradle-invite" role="dialog" aria-label={t('共同唤生邀请')}>
      <strong>{t('{0} 请你一起唤生 {1}', sender, core.name)}</strong>
      <p>{core.temperament}</p>
      {core.coreValues.length > 0 && <ul>{core.coreValues.map((v, i) => <li key={`${i}-${v}`}>{v}</li>)}</ul>}
      {initialGoal && <p className="hint">{t('长期目标')}：{initialGoal}</p>}
      <p className="hint">{t('签名后你会被记为创始人之一，出生后内容不能改。')}</p>
      <div className="row">
        <button type="button" onClick={() => town.answerCradleInvite(true)}>{t('同意一起唤生')}</button>
        <button type="button" className="link" onClick={() => town.answerCradleInvite(false)}>{t('不了')}</button>
      </div>
    </section>
  );
};
