import { useEffect, useState } from 'react';
import { testBridgeConnection, type BridgeProbeResult } from '../../agent/engines/bridgeEngine';
import { adviseTier, probeHardware, type HardwareReport } from '../../agent/hardware';
import { useTown } from '../../app/context';
import { buildDaemonCommands, engineProgressPercent, roomIdFromSearch } from '../../state/ux';
import { choosePlannerEnabled, chooseThoughtsPerMinute, showToast, useTownStore } from '../../state/useTownStore';
import { DEFAULT_BRIDGE, loadBridge, saveBridge } from '../settingsStorage';
import { CastSettings } from './CastSettings';
import { ModelPicker } from './ModelPicker';
import { t } from '../../i18n';

const ENGINE_LABEL = [t('未接模型'), t('本地轻量模型'), t('本地主力模型'), t('旗舰模型或本机模型服务')] as const;
type ModelTab = 'browser' | 'bridge' | 'mcp';

let cachedProbe: Promise<HardwareReport> | null = null;
const probeOnce = (): Promise<HardwareReport> => {
  cachedProbe ??= probeHardware().catch((err: unknown) => {
    cachedProbe = null;
    throw err;
  });
  return cachedProbe;
};

const copyText = (value: string, msg: string) => {
  void navigator.clipboard?.writeText(value).then(() => showToast(msg), () => showToast(t('复制失败')));
};

export const AiSettings = () => {
  const town = useTown();
  const engine = useTownStore((s) => s.engine);
  const chunk = useTownStore((s) => s.chunk);
  const directPeers = useTownStore((s) => s.network.directPeers);
  const agentCards = useTownStore((s) => s.agentCards);
  const thoughtsPerMinute = useTownStore((s) => s.thoughtsPerMinute);
  const plannerEnabled = useTownStore((s) => s.plannerEnabled);
  const [tab, setTab] = useState<ModelTab>('browser');
  const [bridge, setBridge] = useState(DEFAULT_BRIDGE);
  const [report, setReport] = useState<HardwareReport | null>(null);
  const [probeError, setProbeError] = useState(false);
  const [testing, setTesting] = useState(false);
  const [probeResult, setProbeResult] = useState<BridgeProbeResult | null>(null);
  const isLoading = engine.state === 'loading';
  const advice = report && adviseTier(report);
  const room = roomIdFromSearch();
  const cmds = buildDaemonCommands(room, chunk);
  const mcpCount = Object.values(agentCards).filter((c) => /daemon|mcp/i.test(c.runtime ?? '')).length;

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

  const runProbe = async () => {
    setTesting(true);
    setProbeResult(null);
    const result = await testBridgeConnection(bridge.baseUrl, bridge.apiKey);
    setProbeResult(result);
    if (result.ok && result.models.length && !result.models.includes(bridge.model)) {
      setBridge((b) => ({ ...b, model: result.models[0]! }));
    }
    setTesting(false);
  };

  return (
    <div className="stack">
      <div className="ai-current-row">
        <span aria-live="polite">
          {t('当前：')}<b>Tier {engine.state === 'ready' ? engine.tier : 0} · {ENGINE_LABEL[engine.state === 'ready' ? engine.tier : 0]}</b>
        </span>
        {engine.state === 'ready' && engine.tier > 0 && (
          <button type="button" onClick={() => town.setEngine({ tier: 0 })}>{t('停用模型')}</button>
        )}
      </div>

      {isLoading && (
        <div className="stack">
          <progress value={engine.progress} max={1} />
          <p className="hint" role="status">
            {engine.phase === 'download'
              ? t('正在下载模型 {0}%', engineProgressPercent(engine.progress))
              : engine.phase === 'compile'
                ? t('正在编译模型 {0}%', engineProgressPercent(engine.progress))
                : engine.message}
          </p>
          <button type="button" onClick={() => town.setEngine({ tier: 0 })}>{t('取消')}</button>
        </div>
      )}
      {engine.state === 'error' && (
        <div className="stack" role="alert">
          <p className="warn">{t('模型加载失败：{0}', engine.message)}</p>
          <div className="row wrap">
            <button type="button" className="primary" onClick={() => town.retryEngine()}>{t('重试')}</button>
            <button type="button" onClick={() => town.setEngine({ tier: 0 })}>{t('关闭')}</button>
          </div>
        </div>
      )}

      {/* Quick-Connect 3-Tab Model Setup */}
      <section className="card quick-connect">
        <h3>{t('快速接入模型')}</h3>
        <div className="inspector-tabs model-tabs" role="tablist" aria-label={t('模型接入方式')}>
          <button type="button" role="tab" aria-selected={tab === 'browser'} aria-pressed={tab === 'browser'} onClick={() => setTab('browser')}>{t('浏览器内置')}</button>
          <button type="button" role="tab" aria-selected={tab === 'bridge'} aria-pressed={tab === 'bridge'} onClick={() => setTab('bridge')}>{t('本地接口')}</button>
          <button type="button" role="tab" aria-selected={tab === 'mcp'} aria-pressed={tab === 'mcp'} onClick={() => setTab('mcp')}>{t('外部 MCP')}</button>
        </div>

        {tab === 'browser' && (
          <div className="stack">
            {!report && <p className="hint">{probeError ? t('没能完成硬件体检，不影响游玩。') : t('正在体检…')}</p>}
            {report && (
              <div className="hw-badge-row" data-testid="hardware">
                <em className={`role-badge ${report.hasWebGpu ? 'active' : 'needs'}`}>
                  {report.hasWebGpu ? `WebGPU · ${report.maxBufferMB || 0} MB` : t('CPU 回退')}
                </em>
                {advice && <small className="hint">{t('推荐 Tier {0}', advice.recommended)}</small>}
              </div>
            )}
            {report && advice && <ModelPicker report={report} advice={advice} isLoading={isLoading} refreshKey={engine.state} />}
          </div>
        )}

        {tab === 'bridge' && (
          <div className="stack">
            <p className="hint">{t('支持 Ollama / LM Studio 或兼容 OpenAI 接口的地址。')}</p>
            <label>{t('地址')}<input value={bridge.baseUrl} onChange={(e) => setBridge({ ...bridge, baseUrl: e.target.value })} /></label>
            <label>{t('模型名')}
              <input value={bridge.model} list="bridge-models" onChange={(e) => setBridge({ ...bridge, model: e.target.value })} />
              {probeResult?.models && probeResult.models.length > 0 && (
                <datalist id="bridge-models">
                  {probeResult.models.map((m) => <option key={m} value={m} />)}
                </datalist>
              )}
            </label>
            <label>{t('API 密钥（可选）')}<input type="password" value={bridge.apiKey ?? ''} placeholder={t('本机服务通常留空')} onChange={(e) => setBridge({ ...bridge, apiKey: e.target.value })} /></label>
            <label className="check">
              <input type="checkbox" checked={!!bridge.enableThinking} onChange={(e) => setBridge({ ...bridge, enableThinking: e.target.checked })} />
              {t('模型使用思考 / CoT 模式')}
            </label>
            <div className="row wrap">
              <button type="button" disabled={testing || !bridge.baseUrl.trim()} onClick={() => void runProbe()}>
                {testing ? t('检测中…') : t('测试连接')}
              </button>
              <button type="button" className="primary" disabled={isLoading || !bridge.model.trim()} onClick={connectBridge}>{t('连接')}</button>
            </div>
            {probeResult && (
              <p className={probeResult.ok ? 'hint' : 'warn'} role="status">
                {probeResult.ok
                  ? t('连接成功 · {0} ms · 发现 {1} 个模型', probeResult.latencyMs, probeResult.models.length)
                  : `${probeResult.error ?? t('连接失败')} (${probeResult.latencyMs} ms)`}
              </p>
            )}
          </div>
        )}

        {tab === 'mcp' && (
          <div className="stack">
            <div className="hw-badge-row">
              <em className={`role-badge ${mcpCount > 0 ? 'active' : 'paused'}`}>
                {mcpCount > 0 ? t('已检测到 {0} 个外部代理', mcpCount) : t('等待连接')}
              </em>
              <small className="hint">{t('当前直连 {0} 人 · 房间 {1}', directPeers, cmds.room)}</small>
            </div>
            <label>{t('守护进程命令')}
              <input readOnly value={cmds.cli} onFocus={(e) => e.currentTarget.select()} />
            </label>
            <div className="row wrap">
              <button type="button" className="primary" onClick={() => copyText(cmds.cli, t('已复制启动命令'))}>{t('复制启动命令')}</button>
              <button type="button" onClick={() => copyText(cmds.mcpConfig, t('已复制 MCP 配置'))}>{t('复制 MCP 配置')}</button>
            </div>
            <pre className="mcp-snippet">{cmds.mcpConfig}</pre>
          </div>
        )}
      </section>

      {/* 3 Orthogonal Role Toggle Cards */}
      <CastSettings />

      <details>
        <summary>{t('高级调度与冷却预算')}</summary>
        <div className="stack" style={{ marginTop: 8 }}>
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
            {t('启用内置日程规划与定时反思')}
          </label>
        </div>
      </details>
    </div>
  );
};
