/**
 * 当前最上层的原生 <dialog>。弹窗打开时，弹窗外的一切（包括提示条）都点不到，
 * 所以提示条要知道该住进哪个弹窗。
 */
import { useSyncExternalStore } from 'react';

let stack: readonly HTMLElement[] = [];
const listeners = new Set<() => void>();

const update = (next: readonly HTMLElement[]): void => {
  stack = next;
  listeners.forEach((listener) => listener());
};

/** 弹窗 showModal() 之后登记，返回的函数在弹窗关闭时调用。 */
export const registerDialog = (element: HTMLElement): (() => void) => {
  update([...stack, element]);
  return () => update(stack.filter((item) => item !== element));
};

export const topDialog = (): HTMLElement | null => stack.at(-1) ?? null;

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useTopDialog = (): HTMLElement | null => useSyncExternalStore(subscribe, topDialog, () => null);
