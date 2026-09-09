import { describe, expect, it } from 'vitest';

import { csvcut, csvcutStream } from '@cli/commands/csvcut';
import { csvjoin } from '@cli/commands/csvjoin';
import { csvjson } from '@cli/commands/csvjson';
import { csvlook } from '@cli/commands/csvlook';
import { csvsort } from '@cli/commands/csvsort';
import { csvstat } from '@cli/commands/csvstat';
import { RequiredHeaderError } from '@cli/errors';
import { collectCliStreamResult } from '@cli/run';

const context = { cwd: process.cwd(), env: process.env, stdin: 'name,value\na,1\n' };

describe('private CLI adapters', () => {
  it('invokes a buffered command without process side effects', async () => {
    const result = await csvcut(['-c', 'name'], context);

    expect(result).toEqual({ exitCode: 0, stdout: 'name\na\n', stderr: '' });
  });

  it('maps command domain errors to exit code one', async () => {
    const result = await csvstat(['-c', 'missing', '-y', '0'], context);

    expect(result).toEqual({
      exitCode: 1,
      stdout: '',
      stderr:
        "Column 'missing' is invalid. It is neither an integer nor a column name. Column names are: 'name', 'value'\n",
    });
  });

  it('throws typed header errors', async () => {
    await expect(csvcut(['--no-header-row', '--names'], context)).rejects.toBeInstanceOf(
      RequiredHeaderError,
    );
  });

  it('keeps exact decimal fallback behavior', async () => {
    const fractional = `${'0'.repeat(100)}1`;
    const result = await csvstat(['--stdev', '-c', 'value', '-y', '0'], {
      ...context,
      stdin: `value\n1.${fractional}\n2.${fractional}\n`,
    });

    expect(result).toEqual({ exitCode: 0, stdout: '0.707\n', stderr: '' });
  });

  it('collects a streaming command through the private adapter contract', async () => {
    const result = await collectCliStreamResult(csvcutStream(['-c', 'value'], context));

    expect(result).toEqual({ exitCode: 0, stdout: 'value\n1\n', stderr: '' });
  });

  it('runs library-backed formatting adapters', async () => {
    const [json, look, sort, stat] = await Promise.all([
      csvjson([], context),
      csvlook([], context),
      csvsort(['-c', 'value'], context),
      csvstat([], context),
    ]);

    expect(json).toMatchObject({ exitCode: 0, stderr: '' });
    expect(JSON.parse(json.stdout)).toEqual([{ name: 'a', value: true }]);
    expect(look).toMatchObject({ exitCode: 0, stderr: '' });
    expect(look.stdout).toContain('| name | value |');
    expect(sort).toEqual({ exitCode: 0, stdout: 'name,value\na,True\n', stderr: '' });
    expect(stat).toMatchObject({ exitCode: 0, stderr: '' });
    expect(stat.stdout).toContain('Row count: 1');
  });

  it('joins file-backed tables', async () => {
    const fixture = 'tests/fixtures/dummy.csv';
    const result = await csvjoin(['-c', 'a', fixture, fixture], {
      cwd: process.cwd(),
      env: process.env,
    });

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('a,b,c,b2,c2');
  });
});
