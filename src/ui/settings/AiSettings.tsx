import { useEffect, useState } from 'react';
import { adviseTier, probeHardware, type HardwareReport } from '../../agent/hardware';
import { useTown } from '../../app/context';
import { patchTown, showToast, useTownStore } from '../../state/useTownStore';
import { DEFAULT_BRIDGE, loadBridge, saveBridge } from '../settingsStorage';
import { ModelPicker } from './ModelPicker';

const ENGINE_LABEL = ['内置规则（无需下载）', '本地轻量模型', '本地主力模型', '旗舰模型或本机模型服务'] as const;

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
    <dt>WebGPU</dt><dd>{report.hasWebGpu ? report.gpuName : '不可用'}</dd>
    <dt>单缓冲上限</dt><dd>{report.maxBufferMB ? `${report.maxBufferMB} MB` : '无'}</dd>
    <dt>内存</dt><dd>{report.memoryGB === null ? '浏览器未提供' : `${report.memoryGB} GB 或以上`}</dd>
    <dt>算力估计</dt><dd>{report.gflops ? `${report.gflops} GFLOPS` : '未测得'}（用时 {report.probeMs} ms）</dd>
  </dl>
);

export const AiSettings = () => {
  const town = useTown();
  const engine = useTownStore((s) => s.engine);
  const isHosting = useTownStore((s) => s.isHosting);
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
    saveBridge(bridge).catch(() => showToast('桥接配置未能保存'));
  };

  return (
    <div className="stack">
      <p aria-live="polite">当前：<b>Tier {engine.state === 'ready' ? engine.tier : 0} · {ENGINE_LABEL[engine.state === 'ready' ? engine.tier : 0]}</b></p>
      <p className="hint">不下载任何模型也能完整游玩。想和更聪明的智能体聊天，把发言对象切换成身边的智能体，由托管它的邻居替你推理。</p>
      {isLoading && (
        <div className="stack">
          <progress value={engine.progress} max={1} />
          <p className="hint">{engine.message}</p>
          <button type="button" onClick={() => town.setEngine({ tier: 0 })}>取消</button>
        </div>
      )}
      {engine.state === 'error' && <p className="warn" role="alert">{engine.message}。已继续使用内置规则。</p>}
      {engine.state === 'ready' && engine.tier > 0 && <button type="button" onClick={() => town.setEngine({ tier: 0 })}>改回内置规则</button>}

      <h3>这台设备</h3>
      {!report && <p className="hint">{probeError ? '没能完成硬件体检，可以继续使用内置规则。' : '正在体检…'}</p>}
      {report && <HardwareCard report={report} />}
      {advice && <p data-testid="advice">推荐 <b>Tier {advice.recommended}</b>。{advice.reason}</p>}

      <h3>浏览器本地模型</h3>
      <p className="hint">模型在你的设备上运行，对话内容不会上传。生成文字时画面会降到 30 帧。</p>
      {report && advice && <ModelPicker report={report} advice={advice} isLoading={isLoading} refreshKey={engine.state} />}

      <h3>本机模型服务（Tier 3）</h3>
      <p className="hint">连接这台电脑上的 Ollama、LM Studio 等 OpenAI 兼容接口。只接受本机地址。</p>
      <label>地址<input value={bridge.baseUrl} onChange={(e) => setBridge({ ...bridge, baseUrl: e.target.value })} /></label>
      <label>模型名<input value={bridge.model} onChange={(e) => setBridge({ ...bridge, model: e.target.value })} /></label>
      <button type="button" disabled={isLoading || !bridge.model.trim()} onClick={connectBridge}>连接</button>

      <h3>公益托管</h3>
      <label className="check">
        <input type="checkbox" checked={isHosting} onChange={(e) => patchTown({ isHosting: e.target.checked })} />
        人少时，由我的设备带一位智能体居民到广场，并替低配邻居推理
      </label>
    </div>
  );
};
