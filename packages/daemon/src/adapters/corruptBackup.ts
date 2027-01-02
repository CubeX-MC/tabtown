import { copyFileSync, constants } from 'node:fs';

/** Copy an unreadable persisted file aside before a later write can replace it. Never throws. */
export const backupCorruptFile = (path: string, error: unknown): void => {
  const backup = `${path}.corrupt.${Date.now()}.bak`;
  try {
    copyFileSync(path, backup, constants.COPYFILE_EXCL);
    console.warn(`[persistence] 无法读取 ${path}，原文件已备份为 ${backup}`, error);
  } catch (backupError) {
    console.warn(`[persistence] 无法读取 ${path}，且备份失败`, error, backupError);
  }
};

export const isMissingFile = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
