import { HELP_TEXT_CLEAN } from '@constants/help/clean';
import { HELP_TEXT_CUT } from '@constants/help/cut';
import { HELP_TEXT_DEDUPE } from '@constants/help/dedupe';
import { HELP_TEXT_DIFF } from '@constants/help/diff';
import { HELP_TEXT_FORMAT } from '@constants/help/format';
import { HELP_TEXT_GREP } from '@constants/help/grep';
import { HELP_TEXT_IN2CSV } from '@constants/help/in2csv';
import { HELP_TEXT_JOIN } from '@constants/help/join';
import { HELP_TEXT_JSON } from '@constants/help/json';
import { HELP_TEXT_LOOK } from '@constants/help/look';
import { HELP_TEXT_SORT } from '@constants/help/sort';
import { HELP_TEXT_SQL } from '@constants/help/sql';
import { HELP_TEXT_SQL2CSV } from '@constants/help/sql2csv';
import { HELP_TEXT_STACK } from '@constants/help/stack';
import { HELP_TEXT_STAT } from '@constants/help/stat';

/** Complete generated help text keyed by executable name. */
export const HELP_TEXT: Readonly<Record<string, string>> = {
  ...HELP_TEXT_CUT,
  ...HELP_TEXT_DEDUPE,
  ...HELP_TEXT_DIFF,
  ...HELP_TEXT_GREP,
  ...HELP_TEXT_JSON,
  ...HELP_TEXT_FORMAT,
  ...HELP_TEXT_STACK,
  ...HELP_TEXT_CLEAN,
  ...HELP_TEXT_SORT,
  ...HELP_TEXT_LOOK,
  ...HELP_TEXT_STAT,
  ...HELP_TEXT_IN2CSV,
  ...HELP_TEXT_SQL2CSV,
  ...HELP_TEXT_SQL,
  ...HELP_TEXT_JOIN,
};
