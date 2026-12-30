import { summarizeConnectionDiagnostics, type DiagnosticHintCode } from '../../net/reach';
import { patchTown, useTownStore } from '../../state/useTownStore';
import { t } from '../../i18n';

const HINT_TEXT: Record<Exclude<DiagnosticHintCode, 'none'>, string> = {
  no_signaling: t('暂时没有可用的信令服务器，正在自动退避重连'),
  blocked_webrtc: t('浏览器拦截了 WebRTC 直连，请关闭防泄露扩展或配置 TURN'),
  strict_nat: t('检测到严格 NAT 或跨网受限，尝试切换网络或配置 TURN 中继'),
  peer_failed: t('节点握手超时，可能是双方都处于严格 NAT 后，请配置 TURN 中继'),
};

const REACH_LABEL = {
  open: t('已发现公网地址（srflx）'),
  local: t('仅局域网候选（host）'),
  hidden: t('WebRTC 被浏览器拦截'),
  unknown: t('正在探测…'),
} as const;

const LEVEL_LABEL = {
  ok: t('正常'),
  warn: t('受限'),
  error: t('异常'),
} as const;

export const ConnectionDiagnostics = ({ compact = false }: { compact?: boolean }) => {
  const network = useTownStore((s) => s.network);
  const turnServers = useTownStore((s) => s.turnServers);
  const diag = summarizeConnectionDiagnostics(network);

  return (
    <section className={`diag-card tone-${diag.level}`} data-testid="connection-diagnostics" aria-label={t('网络诊断')}>
      <header className="diag-head">
        <h3>{t('网络诊断')}</h3>
        <span className={`diag-pill tone-${diag.level}`}>{LEVEL_LABEL[diag.level]}</span>
      </header>
      <dl className="diag-grid">
        <dt>{t('信令状态')}</dt>
        <dd>{`MQTT ${diag.mqtt.alive}/${diag.mqtt.total} · Nostr ${diag.nostr.alive}/${diag.nostr.total} · Tracker ${diag.torrent.alive}/${diag.torrent.total}`}</dd>
        <dt>{t('WebRTC 直连')}</dt>
        <dd>{turnServers > 0 ? `${diag.directPeers} · TURN ${turnServers}` : String(diag.directPeers)}</dd>
        <dt>{t('ICE / NAT 状态')}</dt>
        <dd>{REACH_LABEL[diag.reach]}</dd>
      </dl>
      {diag.hintCode !== 'none' && (
        <p className={`diag-hint tone-${diag.level}`}>{HINT_TEXT[diag.hintCode]}</p>
      )}
      {compact && (
        <div className="row wrap">
          <button type="button" onClick={() => patchTown({ settingsTab: 'network' })}>{t('网络与 TURN 配置')}</button>
        </div>
      )}
    </section>
  );
};
