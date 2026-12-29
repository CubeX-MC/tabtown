/**
 * Mint / Upload Lost Media Relic Modal (100% ZH source keys + EN dictionary).
 * Accepts .mid, .md, .txt, and any plain-text file (<= 64 KB),
 * OR inline text authoring, plus optional external pointer (https/magnet/ipfs/nostr).
 */
import { useState } from 'react';
import {
  computeCid,
  inferRelicForm,
  inferRelicKind,
  MAX_RELIC_BYTES,
  normalizeExt,
  validatePointerUri,
  validateRelicPayload,
  type RelicForm,
} from '../../packages/core/src/protocol/mediaRelic';
import { useTown } from '../app/context';
import { t } from '../i18n';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';

export const ArchiveMintModal = () => {
  const town = useTown();
  const isOpen = useTownStore((s) => s.isArchiveMintOpen);
  const [title, setTitle] = useState('');
  const [ext, setExt] = useState('.md');
  const [inlineText, setInlineText] = useState('');
  const [fileBytes, setFileBytes] = useState<Uint8Array | null>(null);
  const [fileName, setFileName] = useState('');
  const [pointerUri, setPointerUri] = useState('');
  const [form, setForm] = useState<RelicForm>('book');
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const trimmedPointer = pointerUri.trim();
  const pointerResult = trimmedPointer ? validatePointerUri(trimmedPointer) : null;

  const close = () => patchTown({ isArchiveMintOpen: false });

  const handleFile = async (file: File | null) => {
    if (!file) return;
    if (file.size > MAX_RELIC_BYTES) {
      showToast(t('文件超过 64 KB 上限'));
      return;
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    const dot = file.name.lastIndexOf('.');
    const fExt = dot >= 0 ? normalizeExt(file.name.slice(dot)) : '.txt';
    const check = validateRelicPayload(fExt, buf);
    if (!check.ok) {
      showToast(check.error ?? t('文件格式无效'));
      return;
    }
    setFileBytes(buf);
    setFileName(file.name);
    setExt(check.normalizedExt);
    if (!title.trim()) setTitle(file.name.slice(0, 60));
    setForm(inferRelicForm(check.kind));
  };

  const handleMint = async () => {
    const finalTitle = title.trim();
    if (!finalTitle) {
      showToast(t('请输入标题'));
      return;
    }
    if (trimmedPointer && !pointerResult?.ok) {
      showToast(pointerResult?.error ?? t('外链指针无效'));
      return;
    }

    let payloadBytes: Uint8Array | null = fileBytes;
    if (!payloadBytes && inlineText.trim()) {
      payloadBytes = new TextEncoder().encode(inlineText);
    }

    if (!payloadBytes && !trimmedPointer) {
      showToast(t('请输入正文、上传文件或填写外链指针'));
      return;
    }

    if (payloadBytes) {
      const check = validateRelicPayload(ext, payloadBytes);
      if (!check.ok) {
        showToast(check.error ?? t('媒体内容无效'));
        return;
      }
    }

    setSubmitting(true);
    try {
      const kind = inferRelicKind(ext, !!payloadBytes, !!trimmedPointer);
      const cid = payloadBytes ? await computeCid(payloadBytes) : undefined;
      const err = await town.mintRelic({
        title: finalTitle,
        kind,
        form,
        ext: normalizeExt(ext),
        bytes: payloadBytes ?? undefined,
        cid,
        pointerUri: trimmedPointer || undefined,
      });
      if (err) {
        showToast(err);
        return;
      }
      showToast(t('已铸造并放入背包或世界'));
      setTitle('');
      setInlineText('');
      setFileBytes(null);
      setFileName('');
      setPointerUri('');
      close();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t('铸造失落媒体')}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') close(); }}
    >
      <div className="relic-modal archive-mint">
        <div className="relic-header">
          <h2>📚 {t('铸造失落媒体')}</h2>
          <button type="button" className="relic-close" onClick={close} aria-label={t('关闭')}>×</button>
        </div>

        <div className="mint-body">
          <label className="mint-label">
            <span>{t('标题')}</span>
            <input
              type="text"
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('例如：雨夜广场摇篮曲')}
            />
          </label>

          <div className="mint-row">
            <label className="mint-label">
              <span>{t('实体形态')}</span>
              <select value={form} onChange={(e) => setForm(e.target.value as RelicForm)}>
                <option value="book">📖 {t('书籍')}</option>
                <option value="disc">💿 {t('黑胶唱片')}</option>
                <option value="floppy">💾 {t('软盘')}</option>
              </select>
            </label>
            <label className="mint-label">
              <span>{t('文件格式')}</span>
              <select value={ext} onChange={(e) => setExt(e.target.value)}>
                <option value=".md">.md</option>
                <option value=".txt">.txt</option>
                <option value=".abc">.abc</option>
                <option value=".json">.json</option>
                <option value=".mid">.mid</option>
              </select>
            </label>
          </div>

          <label className="mint-label">
            <span>{t('上传文件（≤ 64 KB：.mid、.md、.txt 或任意文本）')}</span>
            <input
              type="file"
              accept=".mid,.midi,.md,.txt,.abc,.json,.csv,.log,.yaml,.yml,.ini,.html,.svg,.xml"
              onChange={(e) => void handleFile(e.target.files?.[0] ?? null)}
            />
            {fileName && <small className="mint-file-ok">✓ {fileName} ({fileBytes?.byteLength ?? 0} B)</small>}
          </label>

          {!fileBytes && (
            <label className="mint-label">
              <span>{t('或直接编写正文')}</span>
              <textarea
                rows={4}
                value={inlineText}
                onChange={(e) => setInlineText(e.target.value)}
                placeholder={t('留下你的小刊、故事或乐谱…')}
              />
            </label>
          )}

          <label className="mint-label">
            <span>{t('可选外链指针（https://、magnet:、ipfs://、nostr:）')}</span>
            <input
              type="text"
              value={pointerUri}
              onChange={(e) => setPointerUri(e.target.value)}
              placeholder="magnet:?xt=urn:btih:... / https://..."
            />
            {trimmedPointer && pointerResult && (
              <small className={pointerResult.ok ? 'mint-file-ok' : 'mint-err'}>
                {pointerResult.ok
                  ? `✓ ${pointerResult.scheme?.toUpperCase()}: ${pointerResult.displayTarget}`
                  : `✗ ${pointerResult.error}`}
              </small>
            )}
          </label>
        </div>

        <div className="relic-footer">
          <button type="button" onClick={close}>{t('取消')}</button>
          <button type="button" className="primary" disabled={submitting} onClick={() => void handleMint()}>
            {submitting ? t('铸造中…') : t('铸造入库')}
          </button>
        </div>
      </div>
    </div>
  );
};
