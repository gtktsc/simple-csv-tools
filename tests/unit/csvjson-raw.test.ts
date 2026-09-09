import { describe, expect, it } from 'vitest';

import { csvjson } from '@cli/commands/csvjson';

import { runCommand } from '../helpers/run-command.js';

const rawArgs = (quoting: number, ...args: string[]): string[] => [
  '--stream',
  '--no-inference',
  '--snifflimit',
  '0',
  '--quoting',
  String(quoting),
  ...args,
];

describe('csvjson raw quoting modes', () => {
  it.each([
    [2, '{"name": "one", "value": 1.0, "empty": ""}\n'],
    [4, '{"name": "one", "value": 1.0, "empty": null}\n'],
    [5, '{"name": "one", "value": "1", "empty": null}\n'],
  ])('preserves quoting mode %i value types', async (quoting, stdout) => {
    const quotedHeaders = quoting === 5 ? 'name,value,empty' : '"name","value","empty"';
    const quotedName = quoting === 5 ? 'one' : '"one"';
    const result = await runCommand(csvjson, rawArgs(quoting), {
      stdin: `${quotedHeaders}\n${quotedName},1,\n`,
    });

    expect(result).toEqual({ exitCode: 0, stdout, stderr: '' });
  });

  it('formats numeric and null header cells', async () => {
    const result = await runCommand(csvjson, rawArgs(4), {
      stdin: '1,,"name"\n2,,"value"\n',
    });

    expect(result).toEqual({
      exitCode: 0,
      stdout: '{"1.0": 2.0, "null": null, "name": "value"}\n',
      stderr: '',
    });
  });

  it('normalizes raw numeric conversion errors', async () => {
    const result = await runCommand(csvjson, rawArgs(2), {
      stdin: '"name","value"\n"one",not-a-number\n',
    });

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(
      "ValueError: could not convert string to float: 'not-a-number'",
    );
  });

  it('reports empty raw input as StopIteration and preserves a requested BOM', async () => {
    const result = await runCommand(csvjson, rawArgs(4, '--add-bom'), { stdin: '' });

    expect(result).toEqual({ exitCode: 1, stdout: '\uFEFF', stderr: 'StopIteration: \n' });
  });
});

describe('csvjson raw GeoJSON', () => {
  it('creates points, ids, and null geometry with raw numeric values', async () => {
    const result = await runCommand(
      csvjson,
      rawArgs(2, '--lat', 'lat', '--lon', 'lon', '--key', 'id'),
      {
        stdin: '"id","lat","lon","name"\n1,52.2,21.0,"Warsaw"\n2,0,4,"Zero"\n',
      },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('"id": 1.0');
    expect(result.stdout).toContain('"coordinates": [21.0, 52.2]');
    expect(result.stdout).toContain('"geometry": null');
  });

  it('uses explicit geometry JSON', async () => {
    const result = await runCommand(
      csvjson,
      rawArgs(2, '--lat', 'lat', '--lon', 'lon', '--geometry', 'geometry'),
      {
        stdin: '"lat","lon","geometry"\n52.2,21.0,"{""type"":""Point"",""coordinates"":[1,2]}"\n',
      },
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout:
        '{"type": "Feature", "properties": {}, "geometry": {"type": "Point", "coordinates": [1, 2]}}\n',
      stderr: '',
    });
  });

  it('rejects unknown selectors before processing rows', async () => {
    const result = await runCommand(csvjson, rawArgs(2, '--lat', 'missing', '--lon', 'lon'), {
      stdin: '"lat","lon"\n52.2,21.0\n',
    });

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain("ColumnIdentifierError: Column 'missing' is invalid");
  });

  it('returns completed features before a row-level geometry error', async () => {
    const result = await runCommand(
      csvjson,
      rawArgs(2, '--lat', 'lat', '--lon', 'lon', '--geometry', 'geometry'),
      {
        stdin:
          '"lat","lon","geometry"\n52.2,21.0,"{""type"":""Point"",""coordinates"":[1,2]}"\n1,2,3\n',
      },
    );

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain('"coordinates": [1, 2]');
    expect(result.stderr).toContain('TypeError: the JSON object must be str');
  });
});
