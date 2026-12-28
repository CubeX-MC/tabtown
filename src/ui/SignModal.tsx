import { useState, type FormEvent } from 'react';
import { useTown } from '../app/context';
import { patchTown, showToast, useTownStore } from '../state/useTownStore';
import { MAX_SIGN_TEXT } from '../types/world';
import { Modal } from './Modal';

const ROWS = 3;

/** 改写自己立的告示牌 */
export const SignModal = () => {
  const town = useTown();
  const [id] = useState(() => useTownStore.getState().nearbyId);
  const sign = useTownStore((s) => s.props.find((p) => p.id === id));
  const [text, setText] = useState(sign?.text ?? '');
  if (!id || !sign) return null;
  const save = (e: FormEvent) => {
    e.preventDefault();
    const problem = town.builder.writeSign(id, text);
    if (problem) return showToast(problem);
    showToast(text.trim() ? '写好了，路过的人都能看到' : '告示牌擦干净了');
    patchTown({ panel: 'none' });
  };
  return (
    <Modal title="告示牌">
      <form className="stack" onSubmit={save}>
        <textarea autoFocus name="sign" aria-label="告示牌内容" rows={ROWS} maxLength={MAX_SIGN_TEXT} value={text} placeholder="想让路过的人看到什么？" onChange={(e) => setText(e.target.value)} />
        <p className="hint">{text.length}/{MAX_SIGN_TEXT}。只有你能改写自己立的牌子。</p>
        <button type="submit" className="primary">写上去</button>
      </form>
    </Modal>
  );
};
