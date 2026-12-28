/** 渲染层登记拍照函数，业务层按需调用；画布重建时自动换成新的 */
type Camera = () => Promise<string | null>;
let camera: Camera | null = null;

export const setCamera = (next: Camera | null): void => {
  camera = next;
};
export const capturePhoto = async (): Promise<string | null> => (camera ? camera() : null);
