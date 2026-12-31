import { kvDelete, kvGet, kvSet } from '../crypto/idb';
import { capturePhoto } from '../state/photo';
import { patchTown } from '../state/useTownStore';
import type { PostcardDelivery } from '../state/postcardDelivery';
import type { EpisodicHighlight, EpisodicPostcard } from '../types/protocol';
import { isChunkKey } from '../types/world';
export type { PostcardDelivery } from '../state/postcardDelivery';

/** 明信片相册：缩略图与手账都只存本机 IndexedDB，本模块不接触网络与 Y.Doc */
const ALBUM_KEY = 'postcards';
const MAX_ALBUM = 12;
const shotKey = (id: string) => `postcard-shot:${id}`;
const warn = (err: unknown) => console.warn('[postcard] 本地相册读写失败', err);

export const loadAlbum = async (): Promise<EpisodicPostcard[]> => (await kvGet<EpisodicPostcard[]>(ALBUM_KEY)) ?? [];

type CardRef = Pick<EpisodicPostcard, 'id' | 'createdAt'>;
const trim = <T extends CardRef>(cards: readonly T[]): T[] =>
  [...new Map(cards.map((c) => [c.id, c])).values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, MAX_ALBUM);

/** 对方缺少、且合并后仍排得进相册的卡片 */
export const missingCards = (mine: readonly EpisodicPostcard[], theirs: readonly CardRef[]): EpisodicPostcard[] => {
  const kept = new Set(trim<CardRef>([...mine, ...theirs]).map((c) => c.id));
  const known = new Set(theirs.map((c) => c.id));
  return mine.filter((c) => kept.has(c.id) && !known.has(c.id));
};

const HIGHLIGHT_KINDS = ['ritual', 'rescue_ruin', 'human_chat', 'quirk_clash', 'portal_found', 'encounter'];
export const isPostcard = (v: unknown): v is EpisodicPostcard => {
  const c = v as Partial<EpisodicPostcard> | null;
  const isShot = c?.thumbnailDataUrl === undefined || (typeof c.thumbnailDataUrl === 'string' && c.thumbnailDataUrl.startsWith('data:image/'));
  return !!c && typeof c.id === 'string' && Number.isSafeInteger(c.createdAt) && typeof c.narrativeText === 'string' && Number.isFinite(c.afkDurationMinutes) &&
    isChunkKey(c.leadChunk) && isShot && Array.isArray(c.highlights) && c.highlights.every((h) => HIGHLIGHT_KINDS.includes(h?.kind));
};

/** 返回是否真的新增了一张 */
export const mergeIntoAlbum = async (card: EpisodicPostcard): Promise<boolean> => {
  const album = await loadAlbum();
  if (album.some((c) => c.id === card.id)) return false;
  const next = trim([...album, card]);
  await kvSet(ALBUM_KEY, next);
  return next.some((c) => c.id === card.id);
};

export const createPostcards = (onDelivered: () => void = () => {}) => {
  let shots: string[] = [];
  return {
    /** 高显著性事件发生时抓取一张小图；页面在后台时没有画面，改由界面绘制插画 */
    snap: async (highlight: EpisodicHighlight): Promise<void> => {
      if (document.hidden) return;
      try {
        const image = await capturePhoto();
        if (!image) return;
        await kvSet(shotKey(highlight.id), image);
        shots = [...shots, highlight.id];
      } catch (err) {
        warn(err);
      }
    },
    deliver: async ({ postcard, friends, lines }: PostcardDelivery): Promise<void> => {
      let card = postcard;
      try {
        const best = postcard.highlights.find((h) => shots.includes(h.id));
        const thumbnailDataUrl = best && (await kvGet<string>(shotKey(best.id)));
        card = thumbnailDataUrl ? { ...postcard, thumbnailDataUrl } : postcard;
        await Promise.all(shots.map((id) => kvDelete(shotKey(id))));
        shots = [];
        await kvSet(ALBUM_KEY, [card, ...(await loadAlbum())].slice(0, MAX_ALBUM));
        onDelivered();
      } catch (err) {
        warn(err);
      }
      patchTown({ postcard: { postcard: card, friends, lines } });
    },
  };
};
