import { createContext, useContext } from 'react';
import type { TownClient } from './townClient';

export const TownContext = createContext<TownClient | null>(null);

export const useTown = (): TownClient => {
  const town = useContext(TownContext);
  if (!town) throw new Error('TownContext 尚未就绪');
  return town;
};
