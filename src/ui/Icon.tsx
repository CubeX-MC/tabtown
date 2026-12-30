/** 线条图标，全部内联，不请求任何图标库 */
const PATHS = {
  avatar: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8c1-4 4-6 7-6m2.5 4.5L17 21l4-5',
  build: 'M4 8l8-4 8 4-8 4-8-4Zm0 0v8l8 4 8-4V8m-8 4v8',
  pose: 'M12 6.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM5 9l7 1 7-1m-7 1v5m0 0-4 6m4-6 4 6',
  beckon: 'M8 12V5.5a1.5 1.5 0 0 1 3 0V11m0-6.500a1.500 1.500 0 0 1 3 0V11m0-4.500a1.500 1.500 0 0 1 3 0V14c0 4-2 6.500-5.500 6.500S7 18.500 4.500 14.500c-.7-1.200 1-2.300 2-1.300L8 15',
  mesh: 'M5 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm14 3a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM9 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM7 5.500l10 2M6 7l2.500 10M17.500 9.500l-7 8',
  claims: 'M6 3h9l4 4v14H6V3Zm8 0v5h5M9 12h7m-7 4h5',
  settings: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Zm-6 10a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z',
  debug: 'M8 9h8v6a4 4 0 0 1-8 0V9Zm1.500 0a2.500 2.500 0 0 1 5 0M4 8l4 2m12-2-4 2M3.500 14H8m12.500 0H16M5 20l3-3m11 3-3-3',
  chevron: 'M6 9l6 6 6-6',
  soundOn: 'M11 5L6 9H3v6h3l5 4V5Zm4.5 3.5a5 5 0 0 1 0 7m2.8-9.8a9 9 0 0 1 0 12.6',
  soundOff: 'M11 5L6 9H3v6h3l5 4V5Zm5.5 4.5l5 5m0-5l-5 5',
} as const;
export type IconName = keyof typeof PATHS;

export const Icon = ({ name }: { name: IconName }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>
);
