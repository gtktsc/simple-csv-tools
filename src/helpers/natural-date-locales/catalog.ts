import { NaturalDateLocale } from '@helpers/natural-date-locales/base';
import { DE_DE } from '@helpers/natural-date-locales/de-de';
import { EN_AU } from '@helpers/natural-date-locales/en-au';
import { EN_US } from '@helpers/natural-date-locales/en-us';
import { ES } from '@helpers/natural-date-locales/es';
import { FR_FR } from '@helpers/natural-date-locales/fr-fr';
import { NL_NL } from '@helpers/natural-date-locales/nl-nl';
import { PT_BR } from '@helpers/natural-date-locales/pt-br';
import { RU_RU } from '@helpers/natural-date-locales/ru-ru';

const NATURAL_DATE_LOCALES: Readonly<Record<string, NaturalDateLocale>> = Object.freeze({
  en_US: EN_US,
  de_DE: DE_DE,
  en_AU: EN_AU,
  es: ES,
  fr_FR: FR_FR,
  nl_NL: NL_NL,
  pt_BR: PT_BR,
  ru_RU: RU_RU,
});

/**
 * Resolve an exact supported locale identifier with deterministic US-English fallback.
 *
 * @param {string | undefined} locale - Requested locale identifier.
 * @returns {NaturalDateLocale} Immutable parsing tables for the selected locale.
 */
export const resolveNaturalDateLocale = (locale: string | undefined): NaturalDateLocale => {
  return NATURAL_DATE_LOCALES[locale ?? 'en_US'] ?? EN_US;
};
