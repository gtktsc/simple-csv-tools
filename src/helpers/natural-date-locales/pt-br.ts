import { NaturalDateLocale } from '@helpers/natural-date-locales/base';
import { EN_US } from '@helpers/natural-date-locales/en-us';

/** Brazilian Portuguese vocabulary with inherited relative-day offsets. */
export const PT_BR = {
  // This locale overrides names and units, but inherits English offsets.
  ...EN_US,
  id: 'pt_BR',
  dateOrder: 'dmy',
  decimalMark: ',',
  months: [
    ['janeiro', 'jan'],
    ['fevereiro', 'fev'],
    ['março', 'mar'],
    ['abril', 'abr'],
    ['maio', 'mai'],
    ['junho', 'jun'],
    ['julho', 'jul'],
    ['agosto', 'ago'],
    ['setembro', 'set'],
    ['outubro', 'out'],
    ['novembro', 'nov'],
    ['dezembro', 'dez'],
  ],
  weekdays: [
    ['segunda-feira', 'seg'],
    ['terça-feira', 'ter'],
    ['quarta-feira', 'qua'],
    ['quinta-feira', 'qui'],
    ['sexta-feira', 'sex'],
    ['sábado', 'sáb'],
    ['domingo', 'dom'],
  ],
  units: {
    second: ['segundo', 'seg', 's'],
    minute: ['minuto', 'min', 'm'],
    day: ['dia', 'dias', 'd'],
    month: ['mês', 'meses'],
  },
  // Inherited modifiers can raise `KeyError` because this locale defines only part of the unit table.
  relativePrefixes: { in: 1 },
  relativeSuffixes: {},
  relativeBoundaries: {},
  meridians: {},
} as const satisfies NaturalDateLocale;
