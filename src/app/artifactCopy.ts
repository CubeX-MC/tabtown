import { gardenStateAt, getSmallvilleTemplate } from '../../packages/core/src/protocol/smallvilleCatalog';
import type { SemanticArtifact } from '../types/protocol';
import { lang, t } from '../i18n';

const DEFAULT_LOOK: Record<string, string> = {
  cafe_counter: t('吧台开着，糕点还新鲜。'),
  icebox_cooler: t('冰柜里有牛奶、莓果和香草。'),
  ballot_box: t('今晚的投票还开着。'),
  public_chalkboard: t('黑板上写着：黄昏时在喷泉边集合。'),
  library_bookshelf: t('书架开着，可以随便翻。'),
  market_display: t('摊上摆着木料、香草和手作。'),
  campfire_hearth: t('火正暖着，可以在旁边歇一会儿。'),
  garden_bed: t('苗刚浇过水，正等着长。'),
};

const GROWN_LOOK: Record<string, string> = {
  'Sprouting green herbs — ready to tend': t('香草冒出绿芽了，可以再照看。'),
  'In full bloom — fragrant herbs ready to harvest': t('花开了，香草可以采了。'),
  'Painted a small study on the easel': t('架上留着一幅刚画的小画。'),
};

/** 给人看的物件现状。协议里的 stateText 仍留给公民阅读。 */
export const humanArtifactState = (
  artifact: Pick<SemanticArtifact, 'catalogId' | 'stateText' | 'lastMutatedAt'>,
  now = Date.now(),
): string => {
  const live = artifact.catalogId === 'garden_bed'
    ? gardenStateAt(artifact.stateText, artifact.lastMutatedAt, now)
    : artifact.stateText;
  const tpl = getSmallvilleTemplate(artifact.catalogId);
  if (!live || live === 'idle') return t('现在安静着，走近就可以动手。');
  if (GROWN_LOOK[live]) return GROWN_LOOK[live]!;
  if (tpl && live === tpl.defaultState && DEFAULT_LOOK[tpl.id]) return DEFAULT_LOOK[tpl.id]!;
  const action = tpl?.quickActions.find((qa) => qa.stateText === live);
  if (action) return lang === 'en' ? action.labelEn : action.labelZh;
  const played = /^Played on the street piano:\s*(.+)$/.exec(live);
  if (played) return t('刚弹了 {0}', played[1]!);
  return live;
};

export const artifactTitle = (artifact: Pick<SemanticArtifact, 'name' | 'catalogId'>): string => {
  const tpl = getSmallvilleTemplate(artifact.catalogId);
  return tpl ? (lang === 'en' ? tpl.nameEn : tpl.nameZh) : artifact.name;
};

export const mutateHint = (error: string): string => {
  if (error === 'too_far') return t('走近一点再动手');
  if (error === 'mutate_cooldown') return t('稍等一下再改');
  if (error.startsWith('access_denied')) return t('这件东西现在不让你动');
  return error;
};
