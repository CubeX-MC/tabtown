import { useState } from 'react';
import { isAmbienceOn, isSoundOn, setAmbienceOn, setSoundOn } from '../../app/sounds';
import { saveTouchPref, type TouchControlsPref } from '../../state/ux';
import { chooseControls, chooseFog, chooseQuality, patchTown, showToast, useTownStore } from '../../state/useTownStore';
import type { QualityChoice } from '../../world/quality';
import { LANGS, lang, saveLang, t, type Lang } from '../../i18n';
import { unhideAllArtifacts } from '../../state/hiddenArtifacts';
import { ConnectionDiagnostics } from './ConnectionDiagnostics';

const LEVEL_LABEL = { low: t('流畅'), normal: t('标准'), ultra: t('高') } as const;
const QUALITIES: readonly { id: QualityChoice; name: string; detail: string }[] = [
  { id: 'auto', name: t('自动'), detail: t('桌面默认标准，触屏设备默认流畅') },
  { id: 'low', name: t('流畅'), detail: t('DPR 1、仅接触阴影、精简粒子与草丛，帧率最稳') },
  { id: 'normal', name: t('标准'), detail: t('DPR ≤ 1.5、1024 柔和阴影与适中粒子，多人同屏流畅') },
  { id: 'ultra', name: t('高'), detail: t('DPR ≤ 2、2048 阴影、高密草木与泛光，适合独立显卡') },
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
  const touchPref = useTownStore((s) => s.touchPref);
  const isTuring = useTownStore((s) => s.isTuring);
  const [hasSound, setHasSound] = useState(isSoundOn);
  const [hasAmbience, setHasAmbience] = useState(isAmbienceOn);
  const hiddenCount = useTownStore((s) => s.hiddenArtifactIds.length);
  return (
    <div className="stack">
      <h3>{t('语言')}</h3>
      <div className="row wrap" role="radiogroup" aria-label={t('语言')}>
        {LANGS.map(({ id, name }) => <button key={id} type="button" role="radio" aria-checked={lang === id} lang={id} onClick={() => switchTo(id)}>{name}</button>)}
      </div>
      <p className="hint">{t('切换后会重新载入页面。聊天、留言和告示牌保持原文。')}</p>
      <h3>{t('画质模式')}</h3>
      <div className="options" role="radiogroup" aria-label={t('画质模式')}>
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
      <h3>{t('触控控件')}</h3>
      <div className="row wrap" role="radiogroup" aria-label={t('触控控件')}>
        {([
          ['auto', t('自动')],
          ['on', t('总是显示')],
          ['off', t('隐藏')],
        ] as readonly [TouchControlsPref, string][]).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={touchPref === id}
            onClick={() => { saveTouchPref(id); patchTown({ touchPref: id }); }}
          >
            {label}
          </button>
        ))}
      </div>
      <h3>{t('图灵迷雾')}</h3>
      <label className="check">
        <input type="checkbox" checked={isTuring} onChange={(e) => chooseFog(e.target.checked)} />
        {t('图灵迷雾（隐藏人类 / AI 身份标签）')}
      </label>
      <p className="hint">{t('开启后隐藏身份标签，留给你自己猜；猜过并揭晓的人，名片上会写明是谁在操作。')}</p>
      {hiddenCount > 0 && (
        <button type="button" onClick={() => { unhideAllArtifacts(); patchTown({ hiddenArtifactIds: [] }); }}>{t('取消隐藏物件（{0}）', hiddenCount)}</button>
      )}
      <h3>{t('声音')}</h3>
      <label className="check">
        <input type="checkbox" checked={hasSound} onChange={(e) => { setSoundOn(e.target.checked); setHasSound(e.target.checked); }} />
        {t('全部声音（含环境声）')}
      </label>
      <label className="check">
        <input type="checkbox" checked={hasAmbience} onChange={(e) => { setAmbienceOn(e.target.checked); setHasAmbience(e.target.checked); }} />
        {t('风声、雨声、水声与虫鸟')}
      </label>
      <ConnectionDiagnostics compact />
    </div>
  );
};
