import { useState } from 'react';
import { isSoundOn, setSoundOn } from '../../app/sounds';
import { chooseControls, chooseQuality, showToast, useTownStore } from '../../state/useTownStore';
import type { QualityChoice } from '../../world/quality';
import { LANGS, lang, saveLang, t, type Lang } from '../../i18n';

const LEVEL_LABEL = { low: t('低'), normal: t('一般'), ultra: t('超高') } as const;
const QUALITIES: readonly { id: QualityChoice; name: string; detail: string }[] = [
  { id: 'auto', name: t('自动'), detail: t('默认一般画质，跟不上时自动降低') },
  { id: 'low', name: t('低'), detail: t('不画阴影与草丛，适合手机和老电脑') },
  { id: 'normal', name: t('一般'), detail: t('阴影、草丛、灯光与水面') },
  { id: 'ultra', name: t('超高'), detail: t('茂密草木、高动态光照、环境光遮蔽与泛光，建议有独立显卡') },
];
const CONTROLS = [
  { id: 'mc', name: t('点击锁定鼠标'), detail: t('像 Minecraft 那样，移动鼠标就能转视角') },
  { id: 'drag', name: t('按住拖动'), detail: t('拖动画面转视角，点地面走过去') },
] as const;

const switchTo = (next: Lang) => {
  if (next === lang) return;
  try {
    saveLang(next);
    location.reload();
  } catch (err) {
    showToast(err instanceof Error ? err.message : t('操作失败'));
  }
};

export const ViewSettings = () => {
  const quality = useTownStore((s) => s.quality);
  const controls = useTownStore((s) => s.controls);
  const [hasSound, setHasSound] = useState(isSoundOn);
  return (
    <div className="stack">
      <h3>{t('语言')}</h3>
      <div className="row wrap" role="radiogroup" aria-label={t('语言')}>
        {LANGS.map(({ id, name }) => <button key={id} type="button" role="radio" aria-checked={lang === id} lang={id} onClick={() => switchTo(id)}>{name}</button>)}
      </div>
      <p className="hint">{t('切换后会重新载入页面。聊天、留言和告示牌保持原文。')}</p>
      <h3>{t('画质')}</h3>
      <div className="options" role="radiogroup" aria-label={t('画质')}>
        {QUALITIES.map(({ id, name, detail }) => (
          <button key={id} type="button" role="radio" aria-checked={quality.choice === id} onClick={() => chooseQuality(id)}>
            <b>{name}{id === 'auto' && quality.choice === 'auto' && t('（当前：{0}）', LEVEL_LABEL[quality.level])}</b><small>{detail}</small>
          </button>
        ))}
      </div>
      <h3>{t('视角操作')}</h3>
      <div className="options" role="radiogroup" aria-label={t('视角操作')}>
        {CONTROLS.map(({ id, name, detail }) => (
          <button key={id} type="button" role="radio" aria-checked={controls === id} onClick={() => chooseControls(id)}><b>{name}</b><small>{detail}</small></button>
        ))}
      </div>
      <h3>{t('声音')}</h3>
      <label className="check">
        <input type="checkbox" checked={hasSound} onChange={(e) => { setSoundOn(e.target.checked); setHasSound(e.target.checked); }} />
        {t('脚步、搭建与切磋的音效')}
      </label>
    </div>
  );
};
