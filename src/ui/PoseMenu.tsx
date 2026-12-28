import { useTown } from '../app/context';
import { playEffect } from '../app/sounds';
import { MENU_POSES, type MenuPose } from '../state/pose';
import { patchTown, useTownStore } from '../state/useTownStore';

const POSE_LABEL: Record<MenuPose, string> = { lounge: '席地而坐', lie: '躺下', belly: '趴着', spin: '转圈', dance: '跳舞', bow: '鞠躬', cheer: '欢呼' };

/** 动作菜单：挑一个就摆出来，再挑一次或走动就结束 */
export const PoseMenu = () => {
  const town = useTown();
  const isOpen = useTownStore((s) => s.isPoseMenuOpen);
  if (!isOpen) return null;
  const strike = (pose: MenuPose) => {
    town.body.strike(pose);
    playEffect('sit');
    patchTown({ isPoseMenuOpen: false });
  };
  return (
    <section className="card poses" aria-label="动作菜单">
      <div className="row wrap">
        {MENU_POSES.map((pose) => <button key={pose} type="button" onClick={() => strike(pose)}>{POSE_LABEL[pose]}</button>)}
      </div>
      <p className="hint">走动或跳起就会结束动作。长椅、凳子和床沿可以走近按 E 坐下。</p>
    </section>
  );
};
