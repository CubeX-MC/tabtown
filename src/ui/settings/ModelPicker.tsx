import { useEffect, useState } from 'react';
import type { HardwareReport, TierAdvice } from '../../agent/hardware';
import { cacheStateOf, type CacheState } from '../../agent/modelCache';
import { canRun, formatSize, MODELS, recommendModel, vramOf, type ModelOption } from '../../agent/modelCatalog';
import { checkSource, DEFAULT_SOURCE, loadSource } from '../../agent/modelSource';
import { useTown } from '../../app/context';
import { showToast } from '../../state/useTownStore';
import { SourcePicker } from './SourcePicker';
import { t } from '../../i18n';

const CACHE_LABEL: Record<CacheState, string> = {
  none: t('未下载'), partial: t('已下载一部分'), cached: t('已缓存，无需再次下载'), unknown: t('无法读取缓存状态'),
};

const useCacheStates = (hasF16: boolean, source: string, refreshKey: string) => {
  const [states, setStates] = useState<Record<string, CacheState>>({});
  useEffect(() => {
    let isStale = false;
    Promise.all(MODELS.map(async (m) => [m.id, await cacheStateOf(m, hasF16, source).catch((): CacheState => 'unknown')] as const))
      .then((entries) => !isStale && setStates(Object.fromEntries(entries)))
      .catch((err: unknown) => console.warn('[model] 缓存状态读取失败', err));
    return () => {
      isStale = true;
    };
  }, [hasF16, source, refreshKey]);
  return states;
};

/** 选择模型 → 看清体积、量化精度与缓存状态 → 确认后才下载 */
export const ModelPicker = ({ report, advice, isLoading, refreshKey }: {
  report: HardwareReport;
  advice: TierAdvice;
  isLoading: boolean;
  refreshKey: string;
}) => {
  const town = useTown();
  const options = MODELS.filter((m) => canRun(m, report));
  const recommended = recommendModel(advice.recommended, report);
  const [modelId, setModelId] = useState(recommended?.id ?? options[0]?.id ?? '');
  const [isConfirming, setConfirming] = useState(false);
  const [source, setSource] = useState<string>(DEFAULT_SOURCE);
  const [isChecking, setChecking] = useState(false);
  useEffect(() => {
    loadSource().then(setSource, (err: unknown) => console.warn('[model] 下载源读取失败', err));
  }, []);
  const cache = useCacheStates(report.hasF16, source, refreshKey);
  const model = options.find((m) => m.id === modelId);
  if (!model) return <p className="empty">{t('这台设备没有可用的本地模型。')}</p>;

  const state = cache[model.id] ?? 'unknown';
  const enable = (m: ModelOption) => {
    setConfirming(false);
    town.setEngine({ tier: m.tier, backend: m.backend, modelId: m.id, source });
  };
  const download = async (m: ModelOption) => {
    setChecking(true);
    try {
      await checkSource(source, m);
      enable(m);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('下载源不可用'));
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="stack">
      <select value={modelId} aria-label={t('模型')} onChange={(e) => {
        setModelId(e.target.value);
        setConfirming(false);
      }}>
        {options.map((m) => (
          <option key={m.id} value={m.id}>Tier {m.tier} · {m.label} · {formatSize(m.downloadMB)}{m === recommended ? t('（推荐）') : ''}</option>
        ))}
      </select>
      <SourcePicker source={source} onChange={(next) => {
        setSource(next);
        setConfirming(false);
      }} />
      <dl className="facts" data-testid="model-facts">
        <dt>{t('下载体积')}</dt><dd>{t('约')}{' '}{formatSize(model.downloadMB)}</dd>
        <dt>{t('量化精度')}</dt><dd>{model.quant}</dd>
        <dt>{t('本地缓存')}</dt><dd>{CACHE_LABEL[state]}</dd>
        <dt>{t('显存占用')}</dt><dd>{model.vramMB ? t('约 {0}', formatSize(vramOf(model, report.hasF16))) : t('不占用显存')}</dd>
      </dl>
      {model.tier > advice.recommended && model.backend === 'webllm' && (
        <p className="warn">{t('高于推荐档位。画面可能掉帧；显存不足时会自动停用模型。')}</p>
      )}
      {isConfirming ? (
        <div className="confirm" role="alertdialog" aria-label={t('确认下载')}>
          <p>{t('将从')}{' '}{new URL(source).host}{' '}{t('下载约')}{' '}{formatSize(model.downloadMB)}{' '}{t('的模型文件，并保存在浏览器缓存中。使用流量上网时请留意。')}</p>
          <div className="row">
            <button type="button" className="primary" disabled={isChecking} onClick={() => void download(model)}>{isChecking ? t('正在检查下载源…') : t('确认下载')}</button>
            <button type="button" onClick={() => setConfirming(false)}>{t('先不下载')}</button>
          </div>
        </div>
      ) : (
        <button type="button" className="primary" disabled={isLoading} onClick={() => (state === 'cached' ? enable(model) : setConfirming(true))}>
          {state === 'cached' ? t('启用') : t('下载并启用')}
        </button>
      )}
    </div>
  );
};
