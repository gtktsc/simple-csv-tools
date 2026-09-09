import { describe, expect, it } from 'vitest';

import { csvclean } from '@cli/commands/csvclean';
import { csvcut } from '@cli/commands/csvcut';
import { csvformat } from '@cli/commands/csvformat';
import { csvgrep } from '@cli/commands/csvgrep';
import { csvjoin } from '@cli/commands/csvjoin';
import { csvjson } from '@cli/commands/csvjson';
import { csvlook } from '@cli/commands/csvlook';
import { csvsort } from '@cli/commands/csvsort';
import { csvsql } from '@cli/commands/csvsql';
import { csvstack } from '@cli/commands/csvstack';
import { csvstat } from '@cli/commands/csvstat';
import { in2csv } from '@cli/commands/in2csv';
import type { CommandHandler } from '@cli/run';

import { runCommand } from '../helpers/run-command.js';

const encodingError =
  'Your file is not "windows-1252" encoded. Please specify the correct encoding with the --encoding flag. Use the -v flag to see the complete error.\n';
const malformedStdin = Buffer.from([0x61, 0x0a, 0x81, 0x0a]);

const bufferedReaders: Array<[string, CommandHandler, string[]]> = [
  ['csvclean', csvclean, ['--length-mismatch', '-e', 'windows-1252']],
  ['csvcut', csvcut, ['-e', 'windows-1252', '-c', '1']],
  ['csvformat', csvformat, ['-e', 'windows-1252']],
  ['csvgrep', csvgrep, ['-e', 'windows-1252', '-c', '1', '-m', 'x']],
  ['csvjoin', csvjoin, ['-e', 'windows-1252']],
  ['csvjson', csvjson, ['-e', 'windows-1252', '--no-inference']],
  ['csvlook', csvlook, ['-e', 'windows-1252', '--no-inference']],
  ['csvsort', csvsort, ['-e', 'windows-1252', '-c', '1', '--no-inference']],
  ['csvsql', csvsql, ['-e', 'windows-1252', '--no-inference']],
  ['csvstack', csvstack, ['-e', 'windows-1252']],
  ['csvstat', csvstat, ['-e', 'windows-1252', '--count']],
  ['in2csv', in2csv, ['-f', 'csv', '-e', 'windows-1252', '--no-inference']],
];

describe('buffered command stdin encoding', () => {
  it.each(bufferedReaders)('%s preserves raw stdin bytes', async (_name, handler, argv) => {
    const result = await runCommand(handler, argv, {
      readStdinBuffer: async () => malformedStdin,
      readStdin: async () => 'a\n�\n',
    });

    expect(result).toEqual({ exitCode: 1, stdout: '', stderr: encodingError });
  });
});
