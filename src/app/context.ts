import { createContext, useContext } from 'react';
import type { TownClient } from './townClient';
import { t } from '../i18n';

export const TownContext = createContext<TownClient | null>(null);

export const useTown = (): TownClient => {
  const town = useContext(TownContext);
  if (!town) throw new Error(t('TownContext 尚未就绪'));
  return town;
};
