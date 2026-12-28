import { useRef, useState, type FormEvent } from 'react';
import { useTown } from '../../app/context';
import { deserializeIdentity, saveIdentity, serializeIdentity } from '../../crypto/identity';
import { DeviceSettings } from './DeviceSettings';
import { LookPicker } from './LookPicker';
import { downloadText } from '../download';
import { showToast, useTownStore } from '../../state/useTownStore';
import { MAX_NAME_LENGTH } from '../../types/world';
import { t } from '../../i18n';

const reportError = (err: unknown) => showToast(err instanceof Error ? err.message : t('操作失败'));

export const IdentitySettings = () => {
  const town = useTown();
  const identity = useTownStore((s) => s.identity)!;
  const [name, setName] = useState(identity.displayName);
  const [persona, setPersona] = useState(identity.persona);
  const file = useRef<HTMLInputElement>(null);

  const save = (e: FormEvent) => {
    e.preventDefault();
    town.updateProfile({ displayName: name, persona }).then(() => showToast(t('已保存')), reportError);
  };
  const exportFile = () => {
    downloadText(serializeIdentity(identity), t('小镇身份-{0}.json', identity.displayName));
  };
  const importFile = async (selected: File | undefined) => {
    if (!selected) return;
    const next = deserializeIdentity(await selected.text());
    if (!window.confirm(t('切换为“{0}”？当前身份如未导出将无法找回。', next.displayName))) return;
    await saveIdentity(next);
    window.location.reload();
  };

  return (
    <div className="stack">
      {identity.ephemeral && <p className="warn">{t('小镇已在另一个标签页打开，这里使用的是临时身份，关闭后不会保留。')}</p>}
      <form className="stack" onSubmit={save}>
        <label>{t('名字')}<input value={name} maxLength={MAX_NAME_LENGTH} onChange={(e) => setName(e.target.value)} /></label>
        <label>{t('分身的人设与兴趣')}<textarea value={persona} rows={2} maxLength={200} onChange={(e) => setPersona(e.target.value)} /></label>
        <div className="row">
          <button type="submit" className="primary">{t('保存')}</button>
        </div>
      </form>
      <LookPicker />
      <h3>{t('身份备份')}</h3>
      <p className="hint">{t('你的身份只保存在这个浏览器里。备份文件包含私钥，拿到它的人可以冒充你，请妥善保管。')}</p>
      <code className="peer-id">{identity.peerId}</code>
      <div className="row">
        <button type="button" onClick={exportFile}>{t('导出身份')}</button>
        <button type="button" onClick={() => file.current?.click()} disabled={identity.ephemeral}>{t('导入身份')}</button>
        <input ref={file} type="file" accept="application/json" hidden onChange={(e) => {
          importFile(e.target.files?.[0]).catch(reportError);
          e.target.value = '';
        }} />
      </div>
      <DeviceSettings identity={identity} />
    </div>
  );
};
