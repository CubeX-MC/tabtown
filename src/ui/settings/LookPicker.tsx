import { useTown } from '../../app/context';
import { LOOK_VARIATIONS, lookOf, lookSeed, MBTI, type Mbti } from '../../state/looks';
import { showToast, useTownStore } from '../../state/useTownStore';

const TITLE: Record<Mbti, string> = {
  INTJ: '谋略家', INTP: '思考者', ENTJ: '统领', ENTP: '辩手', INFJ: '引路人', INFP: '造梦人', ENFJ: '鼓舞者', ENFP: '冒险家',
  ISTJ: '记录员', ISFJ: '守护者', ESTJ: '总管', ESFJ: '主人家', ISTP: '工匠', ISFP: '艺术家', ESTP: '闯将', ESFP: '表演者',
};
const GROUP_COLORS = ['#8a78b8', '#6fae7c', '#5b8fb8', '#e0a63a'] as const;

/** 按 MBTI 选外观：一型一套行头，“换个肤色发色”只变细节 */
export const LookPicker = () => {
  const town = useTown();
  const seed = useTownStore((s) => s.identity!.avatarSeed);
  const look = lookOf(seed);
  const wear = (avatarSeed: number) => void town.updateProfile({ avatarSeed }).catch((err: unknown) => showToast(err instanceof Error ? err.message : '操作失败'));
  const shuffle = () => Math.floor(Math.random() * LOOK_VARIATIONS);
  return (
    <>
      <h3>形象</h3>
      <div className="looks" role="radiogroup" aria-label="按 MBTI 选择形象">
        {MBTI.map((type, i) => (
          <button key={type} type="button" role="radio" aria-checked={look?.type === type} style={{ borderLeftColor: GROUP_COLORS[Math.floor(i / 4)] }}
            onClick={() => wear(lookSeed(type, look?.variation ?? shuffle()))}><b>{type}</b><small>{TITLE[type]}</small></button>
        ))}
      </div>
      <div className="row">
        <button type="button" onClick={() => wear(look ? lookSeed(look.type, shuffle()) : shuffle())}>换个肤色发色</button>
        <button type="button" onClick={() => wear(shuffle())}>随便穿穿</button>
      </div>
      <p className="hint">只影响外观，别人看到的是衣着，不会看到这四个字母。</p>
    </>
  );
};
