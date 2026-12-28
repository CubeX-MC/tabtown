import type { Trouble } from '../../net/reach';
import { t } from '../../i18n';

/** 连不上别人时的处理办法。放行直连会让对方看到 IP，必须一并说明 */
export const ReachHelp = ({ trouble, hasTurn }: { trouble: Extract<Trouble, 'hidden' | 'local'>; hasTurn: boolean }) => (
  <section className="note" aria-label={t('连不上别人怎么办')}>
    <strong>{trouble === 'hidden' ? t('浏览器不允许小镇直连') : t('网络不允许小镇直连')}</strong>
    {trouble === 'hidden' ? (
      <ul className="steps">
        <li>{t('检查带有“防止 WebRTC 泄露”功能的扩展，包括部分 VPN 和广告拦截扩展，对本站关闭这一项。')}</li>
        <li>{t('Brave：设置 → 隐私和安全 → WebRTC IP 处理策略，选“默认”。')}</li>
        <li>{t('Firefox：在 about:config 中确认 media.peerconnection.ice.relay_only 为 false。')}</li>
      </ul>
    ) : (
      <ul className="steps">
        <li>{t('换一个网络试试，例如手机热点。')}</li>
        <li>{t('开着 VPN 或代理时，换一个支持 UDP 的节点，或让本站不走代理。')}</li>
      </ul>
    )}
    <p className="hint">
      {t('放行后，与你直连的人能看到你的 IP 地址。不想让人看到，就保持现状，在下面填一个 TURN 中继')}
      {hasTurn ? t('（已填写，但没有连通，请检查地址和凭证）') : ''}{t('，别人只会看到中继的地址。改完后请重新加载页面。')}
    </p>
  </section>
);
