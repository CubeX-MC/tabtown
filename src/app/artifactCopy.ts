import { gardenStateAt, getSmallvilleTemplate } from '../../packages/core/src/protocol/smallvilleCatalog';
import { SYSTEM_PEER } from '../../packages/core/src/protocol/world';
import type { PlacedProp, SemanticArtifact } from '../types/protocol';
import { lang, t } from '../i18n';
import { describeCommandError } from './commandCopy';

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
  artifact: Pick<SemanticArtifact, 'catalogId' | 'stateText' | 'lastMutatedAt' | 'name'>,
  now = Date.now(),
): string => {
  const live = artifact.catalogId === 'garden_bed'
    ? gardenStateAt(artifact.stateText, artifact.lastMutatedAt, now)
    : artifact.stateText;
  const tpl = getSmallvilleTemplate(artifact.catalogId);
  if (!live || live === 'idle' || seedTitle(live) || (artifact.name && live === artifact.name && seedTitle(artifact.name))) {
    return t('现在安静着，走近就可以动手。');
  }
  if (GROWN_LOOK[live]) return GROWN_LOOK[live]!;
  if (tpl && live === tpl.defaultState && DEFAULT_LOOK[tpl.id]) return DEFAULT_LOOK[tpl.id]!;
  const action = tpl?.quickActions.find((qa) => qa.stateText === live);
  if (action) return lang === 'en' ? action.labelEn : action.labelZh;
  const bread = /^(?:刚出炉 热面包|Fresh (?:hot )?bread) x(\d+) ?(?:（台面）|\(surface\))$/i.exec(live);
  if (bread) return t('热面包 ×{0} 已出炉', Number(bread[1]));
  const played = /^Played on the street piano:\s*(.+)$/.exec(live);
  if (played) return t('刚弹了 {0}', played[1]!);
  return live;
};

const seedTitle = (name: string): string | null => {
  if (name === 'Bench' || name === t('长椅')) return t('长椅');
  if (name === 'Lamp' || name === t('路灯')) return t('路灯');
  if (name === 'Stall' || name === t('摊位')) return t('摊位');
  if (name === 'Fence' || name === t('栅栏')) return t('栅栏');
  if (name === 'Library' || name === t('图书馆')) return t('图书馆');
  if (name === 'Cafe' || name === t('花房咖啡馆')) return t('花房咖啡馆');
  if (name === 'Market' || name === t('独立市集')) return t('独立市集');
  if (name === 'Workshop' || name === t('工坊')) return t('工坊');
  if (name === 'Canteen' || name === t('公共食堂')) return t('公共食堂');
  if (name === 'Town Hall' || name === t('议事厅')) return t('议事厅');
  if (name === 'Archive Desk' || name === t('档案桌')) return t('档案桌');
  if (name === 'Gramophone' || name === t('留声机')) return t('留声机');
  if (name === 'Lectern' || name === t('讲台')) return t('讲台');
  if (name === 'Bookshelf' || name === t('书架')) return t('书架');
  return null;
};

/** Translate built-in world labels at render time, leaving player names and wire data intact. */
export const propDisplayLabel = (prop: Pick<PlacedProp, 'id' | 'creatorPeerId' | 'label'>): string => {
  const name = prop.label ?? '';
  return prop.creatorPeerId === SYSTEM_PEER && prop.id.startsWith('world_') ? seedTitle(name) ?? name : name;
};

export const artifactTitle = (artifact: Pick<SemanticArtifact, 'name' | 'catalogId'>): string => {
  const tpl = getSmallvilleTemplate(artifact.catalogId);
  if (tpl) return lang === 'en' ? tpl.nameEn : tpl.nameZh;
  return seedTitle(artifact.name) ?? artifact.name;
};

export const mutateHint = (error: string): string => {
  // P1-8：统一定义在 commandCopy；这里保留旧导出给现有调用方，返回的一定是人话。
  return describeCommandError(error, t('改动'));
};
