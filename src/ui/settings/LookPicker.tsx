import { useTown } from '../../app/context';
import { LOOK_VARIATIONS, lookOf, lookSeed, MBTI, type Mbti } from '../../state/looks';
import { showToast, useTownStore } from '../../state/useTownStore';
import { t } from '../../i18n';

export const LOOK_TITLE: Record<Mbti, string> = {
  INTJ: t('谋略家'), INTP: t('思考者'), ENTJ: t('统领'), ENTP: t('辩手'), INFJ: t('引路人'), INFP: t('造梦人'), ENFJ: t('鼓舞者'), ENFP: t('冒险家'),
  ISTJ: t('记录员'), ISFJ: t('守护者'), ESTJ: t('总管'), ESFJ: t('主人家'), ISTP: t('工匠'), ISFP: t('艺术家'), ESTP: t('闯将'), ESFP: t('表演者'),
};
const GROUP_COLORS = ['#8a78b8', '#6fae7c', '#5b8fb8', '#e0a63a'] as const;

/** 按 MBTI 选外观：一型一套行头，“换个肤色发色”只变细节 */
export const LookPicker = () => {
  const town = useTown();
  const seed = useTownStore((s) => s.identity!.avatarSeed);
  const look = lookOf(seed);
  const wear = (avatarSeed: number) => void town.updateProfile({ avatarSeed }).catch((err: unknown) => showToast(err instanceof Error ? err.message : t('操作失败')));
  const shuffle = () => Math.floor(Math.random() * LOOK_VARIATIONS);
  return (
    <>
      <h3>{t('形象')}</h3>
      <div className="looks" role="radiogroup" aria-label={t('按 MBTI 选择形象')}>
        {MBTI.map((type, i) => (
          <button key={type} type="button" role="radio" aria-checked={look?.type === type} style={{ borderLeftColor: GROUP_COLORS[Math.floor(i / 4)] }}
            onClick={() => wear(lookSeed(type, look?.variation ?? shuffle()))}><b>{type}</b><small>{LOOK_TITLE[type]}</small></button>
        ))}
      </div>
      <div className="row">
        <button type="button" onClick={() => wear(look ? lookSeed(look.type, shuffle()) : shuffle())}>{t('换个肤色发色')}</button>
        <button type="button" onClick={() => wear(shuffle())}>{t('随便穿穿')}</button>
      </div>
      <p className="hint">{t('只影响外观，别人看到的是衣着，不会看到这四个字母。')}</p>
    </>
  );
};
