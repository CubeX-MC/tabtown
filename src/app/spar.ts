import type { AuthedLink } from '../net/transport';
import { isActorOn } from '../net/validator';
import { actors, type ActorRuntime } from '../state/actors';
import { MAX_HEARTS } from '../state/pose';
import { patchTown, showToast } from '../state/useTownStore';
import type { LinkPayload, PeerId } from '../types/protocol';
import type { Body } from './body';
import { playEffect } from './sounds';
import { t } from '../i18n';

/**
 * 切磋：双方都亮出架势才打得起来。体力各算各的，由挨打的一方核对后自己扣，
 * 谁也改不了别人的；不留战绩，倒下歇三秒就恢复。
 */
const REACH_M = 2.8;
/** 位置有一两百毫秒的延迟，核对时放宽一点 */
const REACH_SLACK_M = 1.4;
const REACH_Y_M = 2.2;
const ARC_COS = 0.45;
const SWING_GAP_MS = 380;
const STRIKE_GAP_MS = 300;
const RECOVER_MS = 3_200;
const REGEN_MS = 6_000;
const INVITE_M = 10;

interface SparDeps {
  self: ActorRuntime;
  body: Body;
  links: () => readonly AuthedLink[];
  send: (link: AuthedLink, payload: LinkPayload) => void;
  isHidden: (id: PeerId) => boolean;
  now?: () => number;
}

const flat = (a: ActorRuntime, b: ActorRuntime) => Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
const canFight = (actor: ActorRuntime): boolean => (actor.hearts ?? 0) > 0;

export const createSpar = ({ self, body, links, send, isHidden, now = Date.now }: SparDeps) => {
  const struckAt = new Map<PeerId, number>();
  let swungAt = 0;
  let hurtAt = 0;
  let recoverAt = 0;

  const setHearts = (hearts: number | null) => {
    self.hearts = hearts;
    patchTown({ hearts });
  };
  /** 面前最近的对手 */
  const rivalAhead = (): ActorRuntime | null => {
    const [fx, fz] = [Math.sin(self.rotY), Math.cos(self.rotY)];
    return [...actors.values()]
      .filter((a) => !a.isLocal && canFight(a) && !isHidden(a.ownerPeerId) && Math.abs(a.pos.y - self.pos.y) < REACH_Y_M)
      .filter((a) => {
        const gap = flat(a, self);
        return gap < REACH_M && (gap < 0.5 || ((a.pos.x - self.pos.x) * fx + (a.pos.z - self.pos.z) * fz) / gap > ARC_COS);
      })
      .sort((a, b) => flat(a, self) - flat(b, self))[0] ?? null;
  };

  return {
    isOn: () => self.hearts !== null,
    toggle: () => {
      if (body.isDown()) return;
      const isOn = self.hearts === null;
      setHearts(isOn ? MAX_HEARTS : null);
      showToast(isOn ? t('亮出架势：只有同样亮出架势的人能和你过招') : t('收起架势，别人打不到你了'));
    },
    stop: () => {
      if (self.hearts !== null) setHearts(null);
    },
    /** 出一拳。返回是否打中了人 */
    swing: (): boolean => {
      const at = now();
      if (!canFight(self) || body.isDown() || at - swungAt < SWING_GAP_MS) return false;
      swungAt = at;
      body.swing();
      playEffect('swing');
      const rival = rivalAhead();
      const link = rival && links().find((l) => isActorOn(rival.id, l));
      if (!rival || !link) return false;
      send(link, { type: 'strike', actorId: self.id, targetActorId: rival.id });
      playEffect('hit');
      return true;
    },
    /** 收到一击：双方都在切磋、够得着、节奏正常才算数 */
    onStrike: ({ actorId, targetActorId }: Extract<LinkPayload, { type: 'strike' }>, sender: PeerId): boolean => {
      const at = now();
      const rival = actors.get(actorId);
      if (targetActorId !== self.id || !rival || rival.ownerPeerId !== sender || !canFight(self) || !canFight(rival) || body.isDown()) return false;
      if (flat(rival, self) > REACH_M + REACH_SLACK_M || Math.abs(rival.pos.y - self.pos.y) > REACH_Y_M) return false;
      if (at - (struckAt.get(sender) ?? 0) < STRIKE_GAP_MS) return false;
      struckAt.set(sender, at);
      hurtAt = at;
      setHearts(self.hearts! - 1);
      body.shove(self.pos.x - rival.pos.x, self.pos.z - rival.pos.z);
      playEffect('hurt');
      if (self.hearts === 0) {
        body.knockDown();
        recoverAt = at + RECOVER_MS;
        showToast(t('{0} 赢了这一回合，歇口气再来', rival.name));
      }
      return true;
    },
    /** 每半秒左右调用：倒下后恢复，久未挨打时慢慢回血 */
    tick: () => {
      const at = now();
      if (self.hearts === 0 && at >= recoverAt) setHearts(MAX_HEARTS);
      else if (self.hearts !== null && self.hearts > 0 && self.hearts < MAX_HEARTS && at - hurtAt > REGEN_MS) {
        hurtAt = at - REGEN_MS + 1_000;
        setHearts(self.hearts + 1);
      }
    },
    /** 附近正等人应战的那一位 */
    challenger: (): string | null => {
      if (self.hearts !== null) return null;
      return [...actors.values()].find((a) => !a.isLocal && canFight(a) && !isHidden(a.ownerPeerId) && flat(a, self) < INVITE_M)?.name ?? null;
    },
  };
};
export type Spar = ReturnType<typeof createSpar>;
