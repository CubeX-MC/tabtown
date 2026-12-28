import { useState } from 'react';
import { isSoundOn, setSoundOn } from '../../app/sounds';
import { chooseControls, chooseQuality, useTownStore } from '../../state/useTownStore';
import type { QualityChoice } from '../../world/quality';

const LEVEL_LABEL = { low: '低', normal: '一般', ultra: '超高' } as const;
const QUALITIES: readonly { id: QualityChoice; name: string; detail: string }[] = [
  { id: 'auto', name: '自动', detail: '默认一般画质，跟不上时自动降低' },
  { id: 'low', name: '低', detail: '不画阴影与草丛，适合手机和老电脑' },
  { id: 'normal', name: '一般', detail: '阴影、草丛、灯光与水面' },
  { id: 'ultra', name: '超高', detail: '茂密草木、高动态光照、环境光遮蔽与泛光，建议有独立显卡' },
];
const CONTROLS = [
  { id: 'mc', name: '点击锁定鼠标', detail: '像 Minecraft 那样，移动鼠标就能转视角' },
  { id: 'drag', name: '按住拖动', detail: '拖动画面转视角，点地面走过去' },
] as const;

export const ViewSettings = () => {
  const quality = useTownStore((s) => s.quality);
  const controls = useTownStore((s) => s.controls);
  const [hasSound, setHasSound] = useState(isSoundOn);
  return (
    <div className="stack">
      <h3>画质</h3>
      <div className="options" role="radiogroup" aria-label="画质">
        {QUALITIES.map(({ id, name, detail }) => (
          <button key={id} type="button" role="radio" aria-checked={quality.choice === id} onClick={() => chooseQuality(id)}>
            <b>{name}{id === 'auto' && quality.choice === 'auto' && `（当前：${LEVEL_LABEL[quality.level]}）`}</b><small>{detail}</small>
          </button>
        ))}
      </div>
      <h3>视角操作</h3>
      <div className="options" role="radiogroup" aria-label="视角操作">
        {CONTROLS.map(({ id, name, detail }) => (
          <button key={id} type="button" role="radio" aria-checked={controls === id} onClick={() => chooseControls(id)}><b>{name}</b><small>{detail}</small></button>
        ))}
      </div>
      <h3>声音</h3>
      <label className="check">
        <input type="checkbox" checked={hasSound} onChange={(e) => { setSoundOn(e.target.checked); setHasSound(e.target.checked); }} />
        脚步、搭建与切磋的音效
      </label>
    </div>
  );
};
