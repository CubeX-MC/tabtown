import { renderSVG } from 'uqr';
import { useMemo, useState } from 'react';
import { useTown } from '../../app/context';
import { enableSelfSync } from '../../app/ownDevices';
import { decodeDeviceCode, deviceLink, encodeDeviceCode } from '../../crypto/deviceCode';
import { saveIdentity, type Identity } from '../../crypto/identity';
import { showToast, useTownStore } from '../../state/useTownStore';
import { t } from '../../i18n';

const reportError = (err: unknown) => showToast(err instanceof Error ? err.message : t('操作失败'));

const DeviceCode = ({ identity, onClose }: { identity: Identity; onClose: () => void }) => {
  const image = useMemo(
    () => `data:image/svg+xml,${encodeURIComponent(renderSVG(deviceLink(identity, window.location.href), { ecc: 'M', border: 3 }))}`,
    [identity],
  );
  const code = encodeDeviceCode(identity);
  return (
    <div className="confirm">
      <img className="qr" src={image} width={220} height={220} alt={t('身份二维码')} />
      <p className="warn">{t('二维码和密钥串就是你的私钥。不要截图，不要发给任何人；周围没有别人时再打开。')}</p>
      <label>{t('身份密钥串')}<textarea readOnly rows={3} value={code} spellCheck={false} data-testid="device-code" onFocus={(e) => e.target.select()} /></label>
      <div className="row">
        <button type="button" onClick={() => void navigator.clipboard.writeText(code).then(() => showToast(t('已复制，用完请清空剪贴板')), reportError)}>{t('复制密钥串')}</button>
        <button type="button" className="primary" onClick={onClose}>{t('用完了，收起')}</button>
      </div>
    </div>
  );
};

/** 在几台设备上使用同一个身份 */
export const DeviceSettings = ({ identity }: { identity: Identity }) => {
  const town = useTown();
  const isSelfSync = useTownStore((s) => s.isSelfSync);
  const ownDevices = useTownStore((s) => s.ownDevices);
  const [isShown, setShown] = useState(false);
  const [code, setCode] = useState('');

  const show = () => {
    town.setSelfSync(true);
    setShown(true);
  };
  const adopt = async () => {
    const next = decodeDeviceCode(code);
    if (!window.confirm(t('切换为“{0}”？当前身份如未导出将无法找回。', next.displayName))) return;
    await saveIdentity(next);
    await enableSelfSync();
    window.location.reload();
  };

  return (
    <>
      <h3>{t('在另一台设备上使用')}</h3>
      <p className="hint">{t('用手机相机扫二维码，或把密钥串粘贴到另一台设备的这个页面。两边可以同时在线，各有一个角色。')}</p>
      {isShown ? <DeviceCode identity={identity} onClose={() => setShown(false)} /> : (
        <button type="button" disabled={identity.ephemeral} onClick={show}>{t('显示二维码与密钥串')}</button>
      )}
      <label className="check">
        <input type="checkbox" checked={isSelfSync} disabled={identity.ephemeral} onChange={(e) => town.setSelfSync(e.target.checked)} />
        {t('自动同步我的设备：明信片、信任与拉黑名单、还没带回城的荒野见闻')}
      </label>
      <p className="hint" data-testid="own-devices">{ownDevices ? t('现在有 {0} 台你的其他设备在线。', ownDevices) : t('只在两台设备同时打开小镇时同步，内容加密后直接传输。')}</p>
      <label>{t('粘贴另一台设备的密钥串')}<input type="password" autoComplete="off" value={code} spellCheck={false} data-testid="adopt-code" onChange={(e) => setCode(e.target.value)} /></label>
      <button type="button" disabled={!code.trim() || identity.ephemeral} onClick={() => void adopt().catch(reportError)}>{t('改用这个身份')}</button>
    </>
  );
};
