import { useState } from 'react';
import { saveSource, SOURCES } from '../../agent/modelSource';
import { showToast } from '../../state/useTownStore';
import { t } from '../../i18n';

const CUSTOM = 'custom';

/** 模型下载源：官方、镜像或自定义地址 */
export const SourcePicker = ({ source, onChange }: { source: string; onChange: (source: string) => void }) => {
  const isPreset = SOURCES.some((s) => s.url === source);
  const [isCustom, setCustom] = useState(false);
  const [draft, setDraft] = useState('');
  const apply = (url: string) =>
    saveSource(url).then((saved) => {
      setCustom(false);
      onChange(saved);
    }, (err: unknown) => showToast(err instanceof Error ? err.message : t('下载源未能保存')));
  return (
    <>
      <label>{t('下载源')}
        <select value={isCustom ? CUSTOM : source} aria-label={t('下载源')} onChange={(e) => (e.target.value === CUSTOM ? setCustom(true) : void apply(e.target.value))}>
          {SOURCES.map((s) => <option key={s.url} value={s.url}>{s.label}</option>)}
          {!isPreset && <option value={source}>{source}</option>}
          <option value={CUSTOM}>{t('自定义地址…')}</option>
        </select>
      </label>
      {isCustom && (
        <div className="row">
          <input value={draft} placeholder="https://" aria-label={t('自定义下载源')} onChange={(e) => setDraft(e.target.value)} />
          <button type="button" onClick={() => void apply(draft)}>{t('使用')}</button>
        </div>
      )}
      {source !== SOURCES[0].url && <p className="hint">{t('镜像由第三方运营，模型文件以它提供的为准。换源后，之前从别处下载的缓存不会沿用。')}</p>}
    </>
  );
};
