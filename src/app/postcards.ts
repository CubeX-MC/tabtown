import { kvDelete, kvGet, kvSet } from '../crypto/idb';
import { capturePhoto } from '../state/photo';
import { patchTown } from '../state/useTownStore';
import type { EpisodicHighlight, EpisodicPostcard } from '../types/protocol';

/** 明信片相册：缩略图与手账都只存本机 IndexedDB，本模块不接触网络与 Y.Doc */
const ALBUM_KEY = 'postcards';
const MAX_ALBUM = 12;
const shotKey = (id: string) => `postcard-shot:${id}`;
const warn = (err: unknown) => console.warn('[postcard] 本地相册读写失败', err);

export interface PostcardDelivery {
  postcard: EpisodicPostcard;
  friends: string[];
  lines: string[];
}

export const loadAlbum = async (): Promise<EpisodicPostcard[]> => (await kvGet<EpisodicPostcard[]>(ALBUM_KEY)) ?? [];

export const createPostcards = () => {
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
      } catch (err) {
        warn(err);
      }
      patchTown({ postcard: { postcard: card, friends, lines } });
    },
  };
};
