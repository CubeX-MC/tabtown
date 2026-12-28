import { useEffect, useState } from 'react';
import type { HardwareReport, TierAdvice } from '../../agent/hardware';
import { cacheStateOf, type CacheState } from '../../agent/modelCache';
import { canRun, formatSize, MODELS, recommendModel, vramOf, type ModelOption } from '../../agent/modelCatalog';
import { useTown } from '../../app/context';

const CACHE_LABEL: Record<CacheState, string> = {
  none: '未下载', partial: '已下载一部分', cached: '已缓存，无需再次下载', unknown: '无法读取缓存状态',
};

const useCacheStates = (hasF16: boolean, refreshKey: string) => {
  const [states, setStates] = useState<Record<string, CacheState>>({});
  useEffect(() => {
    let isStale = false;
    Promise.all(MODELS.map(async (m) => [m.id, await cacheStateOf(m, hasF16).catch((): CacheState => 'unknown')] as const))
      .then((entries) => !isStale && setStates(Object.fromEntries(entries)))
      .catch((err: unknown) => console.warn('[model] 缓存状态读取失败', err));
    return () => {
      isStale = true;
    };
  }, [hasF16, refreshKey]);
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
  const cache = useCacheStates(report.hasF16, refreshKey);
  const model = options.find((m) => m.id === modelId);
  if (!model) return <p className="empty">这台设备没有可用的本地模型。</p>;

  const state = cache[model.id] ?? 'unknown';
  const enable = (m: ModelOption) => {
    setConfirming(false);
    town.setEngine({ tier: m.tier, backend: m.backend, modelId: m.id });
  };
  return (
    <div className="stack">
      <select value={modelId} aria-label="模型" onChange={(e) => {
        setModelId(e.target.value);
        setConfirming(false);
      }}>
        {options.map((m) => (
          <option key={m.id} value={m.id}>Tier {m.tier} · {m.label} · {formatSize(m.downloadMB)}{m === recommended ? '（推荐）' : ''}</option>
        ))}
      </select>
      <dl className="facts" data-testid="model-facts">
        <dt>下载体积</dt><dd>约 {formatSize(model.downloadMB)}</dd>
        <dt>量化精度</dt><dd>{model.quant}</dd>
        <dt>本地缓存</dt><dd>{CACHE_LABEL[state]}</dd>
        <dt>显存占用</dt><dd>{model.vramMB ? `约 ${formatSize(vramOf(model, report.hasF16))}` : '不占用显存'}</dd>
      </dl>
      {model.tier > advice.recommended && model.backend === 'webllm' && (
        <p className="warn">高于推荐档位。画面可能掉帧；显存不足时会自动停用模型。</p>
      )}
      {isConfirming ? (
        <div className="confirm" role="alertdialog" aria-label="确认下载">
          <p>将从 Hugging Face 下载约 {formatSize(model.downloadMB)} 的模型文件，并保存在浏览器缓存中。使用流量上网时请留意。</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => enable(model)}>确认下载</button>
            <button type="button" onClick={() => setConfirming(false)}>先不下载</button>
          </div>
        </div>
      ) : (
        <button type="button" className="primary" disabled={isLoading} onClick={() => (state === 'cached' ? enable(model) : setConfirming(true))}>
          {state === 'cached' ? '启用' : '下载并启用'}
        </button>
      )}
    </div>
  );
};
