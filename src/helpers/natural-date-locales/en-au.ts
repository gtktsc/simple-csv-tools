import { NaturalDateLocale } from '@helpers/natural-date-locales/base';
import { EN_US } from '@helpers/natural-date-locales/en-us';

/** Australian English locale using shared vocabulary with day-first dates. */
export const EN_AU = {
  ...EN_US,
  id: 'en_AU',
  dateOrder: 'dmy',
} as const satisfies NaturalDateLocale;
