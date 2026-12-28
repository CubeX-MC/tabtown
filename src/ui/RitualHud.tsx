import { useTown } from '../app/context';
import { useTownStore } from '../state/useTownStore';
import { t } from '../i18n';

/** 走近未点亮的蓝图时出现：人数、进度与招手按钮 */
export const RitualHud = () => {
  const town = useTown();
  const ritual = useTownStore((s) => s.ritual);
  if (!ritual) return null;
  const { name, present, required, progress } = ritual;
  return (
    <section className="card ritual" aria-label={t('共鸣仪式')}>
      <p><strong>{name}</strong>{' '}{t('等待共鸣：')}<span data-testid="ritual-count">{present}/{required}</span>{' '}{t('人')}</p>
      <progress value={progress} max={1} aria-label={t('共鸣进度')} />
      <button type="button" onClick={town.beckon}><kbd>G</kbd>{' '}{t('招手叫人')}</button>
    </section>
  );
};

export const Banner = () => {
  const banner = useTownStore((s) => s.banner);
  return <div className="banner-area" role="status">{banner && <p className="banner"><b>{banner.name}</b>{banner.text}</p>}</div>;
};
