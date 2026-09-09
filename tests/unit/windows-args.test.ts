import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { expandWindowsArguments } from '@cli/windows-args';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('Windows argv expansion', () => {
  it('expands home, environment variables, and globs', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'simple-csv-tools-argv-'));
    temporaryDirectories.push(cwd);
    await writeFile(join(cwd, 'a.csv'), 'a\n1\n');
    await writeFile(join(cwd, 'b.csv'), 'a\n2\n');

    await expect(
      expandWindowsArguments(
        [
          '~\\input.csv',
          '%SIMPLE_CSV_TOOLS_FILE%',
          '$SIMPLE_CSV_TOOLS_FILE',
          '*.csv',
          'missing-*.csv',
        ],
        {
          cwd,
          home: 'C:\\Users\\this package',
          env: { SIMPLE_CSV_TOOLS_FILE: 'a.csv' },
        },
      ),
    ).resolves.toEqual([
      join('C:\\Users\\this package', 'input.csv'),
      'a.csv',
      'a.csv',
      'a.csv',
      'b.csv',
      'missing-*.csv',
    ]);
  });

  it('supports exact home, braced variables, defaults, and unknown variables', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'simple-csv-tools-argv-'));
    temporaryDirectories.push(cwd);

    await expect(
      expandWindowsArguments(
        [
          '~',
          '~/input.csv',
          // eslint-disable-next-line no-template-curly-in-string -- Literal expansion syntax under test.
          '${SIMPLE_CSV_TOOLS_FILE}',
          '$UNKNOWN',
          '%UNKNOWN%',
          '1%%2',
          'plain.csv',
        ],
        {
          cwd,
          env: { SIMPLE_CSV_TOOLS_FILE: 'records.csv' },
        },
      ),
    ).resolves.toEqual([
      homedir(),
      join(homedir(), 'input.csv'),
      'records.csv',
      '$UNKNOWN',
      '%UNKNOWN%',
      '1%2',
      'plain.csv',
    ]);
  });

  it('keeps a glob unchanged when its working directory cannot be read', async () => {
    const missingCwd = await mkdtemp(join(tmpdir(), 'simple-csv-tools-argv-missing-'));
    await rm(missingCwd, { recursive: true });

    await expect(
      expandWindowsArguments(['*.csv'], {
        cwd: missingCwd,
        env: {},
        home: homedir(),
      }),
    ).resolves.toEqual(['*.csv']);
  });
});
