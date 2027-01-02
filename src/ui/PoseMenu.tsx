import { useTown } from '../app/context';
import { playEffect } from '../app/sounds';
import { MENU_POSES, type MenuPose } from '../state/pose';
import { keyLabel } from '../state/keymap';
import { patchTown, useTownStore } from '../state/useTownStore';
import { t } from '../i18n';

const POSE_LABEL: Record<MenuPose, string> = { lounge: t('席地而坐'), lie: t('躺下'), belly: t('趴着'), spin: t('转圈'), dance: t('跳舞'), bow: t('鞠躬'), cheer: t('欢呼') };

/** 动作菜单：挑一个就摆出来，再挑一次或走动就结束 */
export const PoseMenu = () => {
  const town = useTown();
  const isOpen = useTownStore((s) => s.isPoseMenuOpen);
  const cameraMode = useTownStore((s) => s.cameraMode);
  if (!isOpen) return null;
  const strike = (pose: MenuPose) => {
    town.touch();
    town.body.strike(pose);
    playEffect('sit');
    patchTown({ isPoseMenuOpen: false });
  };
  return (
    <section className="card poses" aria-label={t('动作菜单')}>
      <div className="row wrap">
        {MENU_POSES.map((pose) => <button key={pose} type="button" onClick={() => strike(pose)}>{POSE_LABEL[pose]}</button>)}
      </div>
      <p className="hint">{t('走动或跳起就会结束动作。长椅、凳子和床沿可以走近按 {0} 坐下。', cameraMode === '2.5d' ? keyLabel('interact') : keyLabel('pointerSecondary'))}</p>
    </section>
  );
};
