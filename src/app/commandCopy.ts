/**
 * P1-8：把所有命令校验失败（CommandErrorCode + reason）翻译成玩家看得懂的话。
 * 覆盖全部 CommandErrorCode；带冷却剩余秒数、所缺材料、所需/相差距离。
 * 本模块不依赖 DOM，可在任何界面里直接调用。
 */
import type { CommandErrorCode } from '../../packages/core/src/protocol/commands';
import type { ItemId } from '../../packages/core/src/protocol/items';
import { browserItemLabel } from '../agent/artifactText';
import { t } from '../i18n';
import { isRawErrorCode } from '../state/ux';

export interface CommandErrorVerdict {
  code?: CommandErrorCode | string;
  reason?: string;
  cooldownRemainingMs?: number;
  distanceM?: number;
  requiredRadiusM?: number;
  missingItems?: readonly { itemId: string; qty: number }[];
  result?: { reason?: string; error?: string };
}

const UPPER_CODE = /^[A-Z][A-Z0-9_]*$/;

const lockedCopy = (reason: string, verb: string): string | null => {
  switch (reason) {
    case 'missing_item':
      return t('材料不够，没法{0}', verb);
    case 'need_midi_disc':
      return t('需要一张黑胶唱片才能{0}', verb);
    case 'need_relic':
      return t('这里需要一份媒体档案');
    case 'backpack_full':
      return t('背包满了，腾出一格再{0}', verb);
    case 'already_repaired':
      return t('已经修好了，不用再{0}', verb);
    case 'invalid_repair_material':
      return t('手里的材料修不了它');
    case 'artifact_not_portable':
      return t('这件东西搬不动');
    case 'nothing_to_take':
    case 'empty_slot':
    case 'gramophone_empty':
    case 'slot_empty':
    case 'container_empty':
      return t('这里是空的，没有东西可以{0}', verb);
    case 'batch_changed':
      return t('这份产物已经换了一批，请重新{0}', verb);
    case 'claim_rejected':
      return t('被别人抢先一步，这份产物没领到');
    case 'gramophone_occupied':
      return t('留声机里已经有一张唱片了');
    case 'lectern_rejects_disc':
      return t('讲台不能放唱片');
    case 'lectern_occupied':
      return t('讲台上已经放着东西了');
    case 'shelf_full':
      return t('书架已经放满了');
    case 'chamber_full':
      return t('炉膛已经满了');
    case 'chamber_occupied':
      return t('炉膛里放着别的东西');
    case 'not_shelf':
    case 'not_smelter':
    case 'not_workbench':
    case 'not_gramophone':
    case 'not_available':
      return t('现在还不能{0}', verb);
    default:
      return null;
  }
};

/**
 * @param verdict 校验结果（或裸错误码 / 旧 reason 字符串；已是人话的字符串会原样返回）
 * @param verb    玩家刚尝试的动词，如 t('坐下')、t('修复')、t('敲击')
 */
export const describeCommandError = (verdict: CommandErrorVerdict | string | null | undefined, verb = t('操作')): string => {
  if (verdict == null) return t('操作没有成功，请稍后再试');
  const v: CommandErrorVerdict = typeof verdict === 'string'
    ? (isRawErrorCode(verdict) ? { code: verdict, reason: verdict } : { reason: verdict })
    : verdict;
  const code = typeof v.code === 'string' ? v.code : '';
  const rawReason = v.reason ?? v.result?.reason ?? v.result?.error ?? '';
  const reason = rawReason;

  // 距离：OUT_OF_RANGE / too_far —— 明确还差几米
  if (code === 'OUT_OF_RANGE' || reason === 'too_far') {
    if (typeof v.distanceM === 'number' && typeof v.requiredRadiusM === 'number' && Number.isFinite(v.distanceM) && Number.isFinite(v.requiredRadiusM)) {
      const gap = Math.max(0, v.distanceM - v.requiredRadiusM);
      return t('再走近 {0} 米才能{1}', gap.toFixed(1), verb);
    }
    if (typeof v.requiredRadiusM === 'number' && Number.isFinite(v.requiredRadiusM)) {
      return t('走到 {0} 米内才能{1}', v.requiredRadiusM.toFixed(1), verb);
    }
    return t('走近一点再{0}', verb);
  }

  // 冷却：剩余秒数（连击冷却不弹 toast，由准星指示；其它地方仍能说清还要等多久）
  if (code === 'ON_COOLDOWN' || reason === 'mutate_cooldown' || reason === 'damage_cooldown') {
    const ms = typeof v.cooldownRemainingMs === 'number' && Number.isFinite(v.cooldownRemainingMs) ? Math.max(0, v.cooldownRemainingMs) : 0;
    if (ms > 0) return t('还在冷却，{0} 秒后再{1}', Math.max(1, Math.ceil(ms / 1000)), verb);
    return t('稍等一下再{0}', verb);
  }

  // 所缺材料（核心校验带出的结构化清单）
  if (v.missingItems && v.missingItems.length > 0) {
    const list = v.missingItems
      .map((m) => `${browserItemLabel(m.itemId as ItemId)} ×${m.qty}`)
      .join(t('、'));
    return t('缺少材料：{0}，才能{1}', list, verb);
  }

  // 权限
  if (code === 'ACCESS_DENIED' || reason.startsWith('access_denied')) {
    const rule = reason.split(':')[1] ?? '';
    if (rule === 'holder_only') return t('只有持有人才能{0}', verb);
    if (rule === 'claim_gated') return t('需要承诺函才能{0}', verb);
    if (rule === 'trust_gated') return t('对方还不够信任你，暂时不能{0}', verb);
    if (rule === 'not_owner' || rule === 'creator_mismatch') return t('只有主人才能{0}', verb);
    return t('现在还不能{0}这件东西', verb);
  }

  // 约束
  if (code === 'CONSTRAINT_FAILED' || reason.startsWith('constraint_violated')) {
    return t('这件东西被固定在这里，不能{0}', verb);
  }

  // 找不到
  if (code === 'NOT_FOUND' || reason.endsWith('_not_found') || reason === 'artifact_kind_mismatch') {
    return t('找不到可以{0}的东西', verb);
  }

  // 状态不对
  if (reason === 'artifact_dismantled' || reason === 'artifact_destroyed') {
    return t('这件东西已经拆掉了，没法再{0}', verb);
  }
  if (code === 'INVALID_STATE' || reason === 'landmark_destroyed') {
    return t('这件东西现在的状态不能{0}', verb);
  }

  // 前置条件
  const specific = lockedCopy(reason, verb);
  if (specific) return specific;
  // 已经是人话（例如 ProductionCopy 生成的句子）就保留
  if (reason && !isRawErrorCode(reason)) return reason;
  if (code === 'LOCKED_PRECONDITION') return t('现在还不能{0}', verb);

  if (code === 'INVALID_ARGUMENT') return t('现在没法{0}，请换个方式再试', verb);
  if (UPPER_CODE.test(code) || reason) return t('操作没有成功，请稍后再试');
  return t('操作没有成功，请稍后再试');
};

/** 供 toast 层兜底：只要文本看起来是裸枚举码，就一定替换成通用人话。 */
export const looksLikeRawErrorCode = (text: string): boolean => UPPER_CODE.test(text) || isRawErrorCode(text);
