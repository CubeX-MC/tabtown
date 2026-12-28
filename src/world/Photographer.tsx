import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { setCamera } from '../state/photo';
import { t } from '../i18n';

const WIDTH = 320;
const HEIGHT = 180;
const QUALITY = 0.72;

const toDataUrl = (blob: Blob): Promise<string> => new Promise((ok, fail) => {
  const reader = new FileReader();
  reader.onload = () => ok(String(reader.result));
  reader.onerror = () => fail(reader.error ?? new Error(t('读取快照失败')));
  reader.readAsDataURL(blob);
});

/** 为见闻明信片拍一张 320×180 的小图。缩放与编码都是异步的，不阻塞渲染 */
export const Photographer = () => {
  const { gl, scene, camera } = useThree();
  useEffect(() => {
    setCamera(async () => {
      gl.render(scene, camera); // 画布不保留缓冲区，须在同一任务内取像
      const source = gl.domElement;
      const crop = Math.min(source.width / WIDTH, source.height / HEIGHT);
      const [w, h] = [Math.floor(WIDTH * crop), Math.floor(HEIGHT * crop)];
      if (!w || !h) return null;
      const bitmap = await createImageBitmap(source, Math.floor((source.width - w) / 2), Math.floor((source.height - h) / 2), w, h, { resizeWidth: WIDTH, resizeHeight: HEIGHT });
      const canvas = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT });
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
      bitmap.close();
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/webp', QUALITY));
      return blob && toDataUrl(blob);
    });
    return () => setCamera(null);
  }, [gl, scene, camera]);
  return null;
};
