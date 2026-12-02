/**
 * App strings in English and Spanish, split by area. Spanish is written for
 * Miami homeowners (tú, plain words), not translated word by word.
 */
import { useT } from '@ias/ui';
import { account } from './account';
import { auth } from './auth';
import { billing } from './billing';
import { common } from './common';
import { home } from './home';
import { membership } from './membership';
import { model3d } from './model3d';
import { property } from './property';
import { visits } from './visits';

export const dictionaries = {
  en: { ...common.en, ...auth.en, ...home.en, ...property.en, ...visits.en, ...billing.en, ...membership.en, ...account.en, ...model3d.en },
  es: { ...common.es, ...auth.es, ...home.es, ...property.es, ...visits.es, ...billing.es, ...membership.es, ...account.es, ...model3d.es },
};

export type AppKey = keyof typeof dictionaries.en;

/** Translator typed with the app's keys: t('home.title'), t('code.sentTo', { destination }). */
export const useAppT = () => useT<AppKey>();
