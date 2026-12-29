import { useEffect, useState } from 'react';
import { adviseTier, probeHardware, type HardwareReport } from '../../agent/hardware';
import { useTown } from '../../app/context';
import { choosePlannerEnabled, chooseThoughtsPerMinute, patchTown, showToast, useTownStore } from '../../state/useTownStore';
import { DEFAULT_BRIDGE, loadBridge, saveBridge } from '../settingsStorage';
import { CastSettings } from './CastSettings';
import { ModelPicker } from './ModelPicker';
import { t } from '../../i18n';

const ENGINE_LABEL = [t('未接模型'), t('本地轻量模型'), t('本地主力模型'), t('旗舰模型或本机模型服务')] as const;

let cachedProbe: Promise<HardwareReport> | null = null;
/** 每次打开页面只体检一次；失败则允许下次重试 */
const probeOnce = (): Promise<HardwareReport> => {
  cachedProbe ??= probeHardware().catch((err: unknown) => {
    cachedProbe = null;
    throw err;
  });
  return cachedProbe;
};

const HardwareCard = ({ report }: { report: HardwareReport }) => (
  <dl className="facts" data-testid="hardware">
    <dt>WebGPU</dt><dd>{report.hasWebGpu ? report.gpuName : t('不可用')}</dd>
    <dt>{t('单缓冲上限')}</dt><dd>{report.maxBufferMB ? `${report.maxBufferMB} MB` : t('无')}</dd>
    <dt>{t('内存')}</dt><dd>{report.memoryGB === null ? t('浏览器未提供') : t('{0} GB 或以上', report.memoryGB)}</dd>
    <dt>{t('算力估计')}</dt><dd>{report.gflops ? `${report.gflops} GFLOPS` : t('未测得')}{t('（用时')}{' '}{report.probeMs}{' '}{t('ms）')}</dd>
  </dl>
);

export const AiSettings = () => {
  const town = useTown();
  const engine = useTownStore((s) => s.engine);
  const isHosting = useTownStore((s) => s.isHosting);
  const thoughtsPerMinute = useTownStore((s) => s.thoughtsPerMinute);
  const plannerEnabled = useTownStore((s) => s.plannerEnabled);
  const [bridge, setBridge] = useState(DEFAULT_BRIDGE);
  const [report, setReport] = useState<HardwareReport | null>(null);
  const [probeError, setProbeError] = useState(false);
  const isLoading = engine.state === 'loading';
  const advice = report && adviseTier(report);

  useEffect(() => {
    loadBridge().then(setBridge, (err: unknown) => console.warn('桥接配置读取失败', err));
    probeOnce().then(setReport, (err: unknown) => {
      console.warn('[hardware] 体检失败', err);
      setProbeError(true);
    });
  }, []);

  const connectBridge = () => {
    town.setEngine({ tier: 3, backend: 'bridge', ...bridge });
    saveBridge(bridge).catch(() => showToast(t('桥接配置未能保存')));
  };

  return (
    <div className="stack">
      <p aria-live="polite">{t('当前：')}<b>Tier {engine.state === 'ready' ? engine.tier : 0} · {ENGINE_LABEL[engine.state === 'ready' ? engine.tier : 0]}</b></p>
      <p className="hint">{t('不接模型也能完整游玩，只是你这边不会有智能体居民，托管时分身会原地休息。遇到别人托管的居民，仍可把发言对象切换成它来聊天。')}</p>
      {isLoading && (
        <div className="stack">
          <progress value={engine.progress} max={1} />
          <p className="hint">{engine.message}</p>
          <button type="button" onClick={() => town.setEngine({ tier: 0 })}>{t('取消')}</button>
        </div>
      )}
      {engine.state === 'error' && <p className="warn" role="alert">{engine.message}{t('。现在没有接模型。')}</p>}
      {engine.state === 'ready' && engine.tier > 0 && <button type="button" onClick={() => town.setEngine({ tier: 0 })}>{t('停用模型')}</button>}

      <CastSettings />

      <h3>{t('这台设备')}</h3>
      {!report && <p className="hint">{probeError ? t('没能完成硬件体检，不影响游玩。') : t('正在体检…')}</p>}
      {report && <HardwareCard report={report} />}
      {advice && <p data-testid="advice">{t('推荐')}{' '}<b>Tier {advice.recommended}</b>{t('。')}{advice.reason}</p>}

      <h3>{t('浏览器本地模型')}</h3>
      <p className="hint">{t('模型在你的设备上运行，对话内容不会上传。生成文字时画面会降到 30 帧。')}</p>
      {report && advice && <ModelPicker report={report} advice={advice} isLoading={isLoading} refreshKey={engine.state} />}

      <h3>{t('外部大脑桥接（Tier 3）')}</h3>
      <p className="hint">{t('连接本机 Ollama / LM Studio，或任意兼容 OpenAI 接口的局域网或云端网关。密钥仅保存在这台设备。')}</p>
      <label>{t('地址')}<input value={bridge.baseUrl} onChange={(e) => setBridge({ ...bridge, baseUrl: e.target.value })} /></label>
      <label>{t('模型名')}<input value={bridge.model} onChange={(e) => setBridge({ ...bridge, model: e.target.value })} /></label>
      <label>{t('API 密钥（可选）')}<input type="password" value={bridge.apiKey ?? ''} placeholder={t('本机服务通常留空')} onChange={(e) => setBridge({ ...bridge, apiKey: e.target.value })} /></label>
      <label className="check">
        <input
          type="checkbox"
          checked={!!bridge.enableThinking}
          onChange={(e) => setBridge({ ...bridge, enableThinking: e.target.checked })}
        />
        {t('模型使用思考 / CoT 模式（放宽 Token 额度并分离思考内容）')}
      </label>
      <button type="button" disabled={isLoading || !bridge.model.trim()} onClick={connectBridge}>{t('连接')}</button>

      <h3>{t('算力冷却预算')}</h3>
      <label>
        {t('每个托管 AI 每分钟最多自主思考：{0} 次', thoughtsPerMinute)}
        <input
          type="range"
          min={1}
          max={12}
          step={1}
          value={thoughtsPerMinute}
          onChange={(e) => {
            const next = Number(e.target.value);
            chooseThoughtsPerMinute(next);
            town.setThoughtsPerMinute(next);
          }}
        />
      </label>

      <label className="check">
        <input
          type="checkbox"
          checked={plannerEnabled}
          onChange={(e) => {
            choosePlannerEnabled(e.target.checked);
            town.setPlannerEnabled(e.target.checked);
          }}
        />
        {t('启用内置日程规划与定时反思（仅作用于浏览器托管运行时，可关闭以保持自由响应）')}
      </label>

      <h3>{t('公益托管')}</h3>
      <label className="check">
        <input type="checkbox" checked={isHosting} onChange={(e) => patchTown({ isHosting: e.target.checked })} />
        {t('让我的模型替没接模型的邻居回答问题')}
      </label>
    </div>
  );
};
