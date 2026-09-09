import { NaturalDateLocale } from '@helpers/natural-date-locales/base';
import { EN_US } from '@helpers/natural-date-locales/en-us';

/** Spanish month and weekday vocabulary with inherited relative expressions. */
export const ES = {
  // This locale inherits English relative vocabulary.
  ...EN_US,
  id: 'es',
  dateOrder: 'dmy',
  decimalMark: ',',
  months: [
    ['enero', 'ene'],
    ['febrero', 'feb'],
    ['marzo', 'mar'],
    ['abril', 'abr'],
    ['mayo', 'may'],
    ['junio', 'jun'],
    ['julio', 'jul'],
    ['agosto', 'ago'],
    ['septiembre', 'sep'],
    ['octubre', 'oct'],
    ['noviembre', 'nov'],
    ['diciembre', 'dic'],
  ],
  weekdays: [
    ['lunes', 'lun'],
    ['martes', 'mar'],
    ['miércoles', 'mié'],
    ['jueves', 'jue'],
    ['viernes', 'vie'],
    ['sábado', 'sáb'],
    ['domingo', 'dom'],
  ],
  relativeSuffixes: {
    from: 0,
    before: 0,
    after: 0,
    ago: 0,
    prior: 0,
    prev: 0,
    last: 0,
    next: 0,
    previous: 0,
    'end of': 0,
    this: 0,
  },
  meridians: {},
} as const satisfies NaturalDateLocale;
