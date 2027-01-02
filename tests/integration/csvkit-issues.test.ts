import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  csvcleanStream,
  csvformatStream,
  csvgrepStream,
  csvjoin,
  csvjson,
  csvjsonStream,
  csvlook,
  csvsort,
  csvstat,
} from '../../src/api/commands.js';
import { runWithStdin } from '../helpers/run-command.js';

/**
 * Behavior that csvkit 2.2.0 gets wrong and this package fixes on purpose.
 * Each title names the upstream report that describes the failure.
 */
describe('fixed csvkit issues', () => {
  let directory: string;
  const file = async (name: string, text: string): Promise<string> => {
    const path = join(directory, name);
    await writeFile(path, text);
    return path;
  };

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'simple-csv-issues-'));
  });
  afterAll(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  describe('join', () => {
    it('honors --zero for numeric join columns (csvkit#1397)', async () => {
      const left = await file('left.csv', 'x,id,name\n9,1,Ada\n9,2,Bob\n');
      const right = await file('right.csv', 'y,id,city\n1,2,Oslo\n2,1,Rome\n');
      const zero = await runWithStdin(csvjoin, ['--zero', '-c', '1', left, right]);
      const named = await runWithStdin(csvjoin, ['-c', 'id', left, right]);
      expect(zero).toEqual(named);
      expect(zero.stdout).toBe('x,id,name,y,city\n9,1,Ada,2,Rome\n9,2,Bob,1,Oslo\n');
    });

    it('matches later files against the first known key in an outer join (csvkit#1434)', async () => {
      const a = await file('a.csv', 'ka,a\nX,A\n');
      const b = await file('b.csv', 'b,kb\nB,Y\n');
      const c = await file('c.csv', 'kc,c\nY,C\n');
      const result = await runWithStdin(csvjoin, ['-I', '--outer', '-c', 'ka,kb,kc', a, b, c]);
      expect(result.stdout).toBe('ka,a,b,kb,kc,c\nX,A,,,,\n,,B,Y,Y,C\n');
    });

    it('names the real executable in usage errors', async () => {
      const result = await runWithStdin(csvjoin, ['--left', 'a.csv', 'b.csv']);
      expect(result.exitCode).toBe(2);
      expect(result.stderr).toContain('usage: simple-csv-join ');
      expect(result.stderr).toContain('simple-csv-join: error: ');
    });
  });

  describe('json', () => {
    const points = 'id,lat,lon,extra\n7,12,34,56\n';
    it.each([
      ['one-based selectors', ['--lat', '2', '--lon', '3']],
      ['zero-based selectors', ['--zero', '--lat', '1', '--lon', '2']],
      ['named selectors', ['--lat', 'lat', '--lon', 'lon']],
    ])('reads GeoJSON coordinates with %s (csvkit#1403)', async (_title, selectors) => {
      for (const raw of [[], ['--stream', '-I', '-y', '0']]) {
        const result = await runWithStdin(
          csvjsonStream,
          ['--no-bbox', ...raw, ...selectors],
          points,
        );
        expect(result.stderr).toBe('');
        expect(result.stdout).toContain('"coordinates": [34.0, 12.0]');
      }
    });

    it('keeps the first record when streaming without a header (csvkit#1392)', async () => {
      const result = await runWithStdin(
        csvjsonStream,
        ['--stream', '-I', '-y', '0', '-H'],
        'Alice,10\nBob,20\n',
      );
      expect(result.stdout).toBe('{"a": "Alice", "b": "10"}\n{"a": "Bob", "b": "20"}\n');
    });

    it('writes no geometry for a coordinate that is not finite', async () => {
      const result = await runWithStdin(
        csvjson,
        ['--lat', 'lat', '--lon', 'lon'],
        'id,lat,lon\n1,NaN,5\n2,3,4\n',
      );
      const json = JSON.parse(result.stdout) as { bbox: number[]; features: object[] };
      expect(json.bbox).toEqual([4, 3, 4, 3]);
      expect(json.features[0]).toMatchObject({ geometry: null });
    });

    it('streams GeoJSON without a header (csvkit#1392)', async () => {
      const result = await runWithStdin(
        csvjsonStream,
        ['--stream', '-I', '-y', '0', '-H', '--lat', 'b', '--lon', 'c'],
        'Alice,22,114\n',
      );
      expect(result.stdout).toContain('"properties": {"a": "Alice"}');
      expect(result.stdout).toContain('"coordinates": [114.0, 22.0]');
    });

    it.each([[['--stream', '-I', '-y', '0']], [['--stream']], [[]]])(
      'gives a row without coordinates a null geometry with %j (csvkit#1441)',
      async (flags) => {
        const result = await runWithStdin(
          csvjsonStream,
          [...flags, '--lat', 'lat', '--lon', 'lon'],
          'name,lat,lon\nshop,1,2\npark,3\nlibrary,4,5\n',
        );
        expect(result).toMatchObject({ exitCode: 0, stderr: '' });
        expect(result.stdout.match(/"type": "Feature"/gu)).toHaveLength(3);
        expect(result.stdout.match(/"geometry": null/gu)).toHaveLength(1);
      },
    );

    it.each([[['--stream', '-I', '-y', '0']], [[]]])(
      'keeps points and properties whose value is zero with %j',
      async (flags) => {
        const result = await runWithStdin(
          csvjsonStream,
          [...flags, '--lat', 'lat', '--lon', 'lon'],
          'name,count,lat,lon\nequator,0,0,6.5\nnorth,5,10,6.5\n',
        );
        expect(result.stdout).toContain('"coordinates": [6.5, 0.0]');
        expect(result.stdout).toMatch(/"count": "?0/u);
      },
    );
  });

  it('writes one JSON record per line with json --stream --indent (csvkit#1420)', async () => {
    const coordinates = ['--lat', 'lat', '--lon', 'lon'];
    for (const flags of [[], ['-I', '-y', '0'], coordinates, ['-I', '-y', '0', ...coordinates]]) {
      const result = await runWithStdin(
        csvjsonStream,
        ['--stream', '-i', '2', ...flags],
        'name,lat,lon\noak,1.5,2.5\npine,3.5,4.5\n',
      );
      const lines = result.stdout.trimEnd().split('\n');
      expect(lines).toHaveLength(2);
      for (const line of lines) expect(() => JSON.parse(line) as unknown).not.toThrow();
    }
  });

  it('numbers data rows from 1 with format --skip-header (csvkit#1424)', async () => {
    for (const extra of [[], ['-U', '2']]) {
      const result = await runWithStdin(
        csvformatStream,
        ['-E', '-l', ...extra],
        'name\nAlice\nBob\n',
      );
      expect(result.stdout.replaceAll('"', '')).toBe('1,Alice\n2,Bob\n');
    }
  });

  it('searches the data column with grep -H -l -c a (csvkit#1418)', async () => {
    const result = await runWithStdin(
      csvgrepStream,
      ['-H', '-l', '-c', 'a', '-m', 'oak'],
      'oak,10\npine,20\noak,30\n',
    );
    expect(result.stdout).toBe('line_numbers,a,b\n1,oak,10\n3,oak,30\n');
  });

  it('writes valid JSON for NaN and infinity', async () => {
    const result = await runWithStdin(csvjsonStream, [], 'a,b\nNaN,1\n2,Infinity\n');
    expect(JSON.parse(result.stdout)).toEqual([
      { a: null, b: 1 },
      { a: 2, b: null },
    ]);
    const stats = await runWithStdin(csvstat, ['--json'], 'a\nNaN\n2\n');
    expect(JSON.parse(stats.stdout)).toMatchObject([{ column_name: 'a', mean: null }]);
  });

  it('writes numbers and durations as GeoJSON properties', async () => {
    const result = await runWithStdin(
      csvjsonStream,
      ['--lat', 'lat', '--lon', 'lon', '-k', 'id'],
      'id,lat,lon,size,start\n7,1.5,2.5,10,12:30\n8,1.5,2.5,11,13:45\n',
    );
    expect(result).toMatchObject({ exitCode: 0, stderr: '' });
    expect(JSON.parse(result.stdout)).toMatchObject({
      features: [
        { id: '7', properties: { size: 10, start: '0:12:30' } },
        { id: '8', properties: { size: 11, start: '0:13:45' } },
      ],
    });
  });

  it('does not split a comma file at spaces or colons', async () => {
    const result = await runWithStdin(
      csvjsonStream,
      ['-I'],
      'full name,birth date\nJan Kowalski,1 May\nAnna Nowak,2 May\n',
    );
    expect(JSON.parse(result.stdout)).toEqual([
      { 'full name': 'Jan Kowalski', 'birth date': '1 May' },
      { 'full name': 'Anna Nowak', 'birth date': '2 May' },
    ]);
    const single = await runWithStdin(csvlook, ['-I'], 'full name\nJan Kowalski\nAnna Nowak\n');
    expect(single.stderr).toBe('');
    expect(single.stdout).toContain('| Jan Kowalski |');
  });

  it('returns no records for empty input with json --stream', async () => {
    await expect(runWithStdin(csvjsonStream, ['--stream', '-I', '-y', '0'], '')).resolves.toEqual({
      exitCode: 0,
      stdout: '',
      stderr: '',
    });
  });

  describe('clean', () => {
    it('joins short rows together with a length check (csvkit#1387)', async () => {
      const result = await runWithStdin(
        csvcleanStream,
        ['--join-short-rows', '--length-mismatch'],
        'a,b,c\n1,cat\ndog,c\n',
      );
      expect(result.stdout).toBe('a,b,c\n1,cat\n1,"cat\ndog",c\n');
      expect(result).toMatchObject({ exitCode: 0, stderr: '' });
    });

    it('joins onto a first short row that is empty (csvkit#1382)', async () => {
      const result = await runWithStdin(
        csvcleanStream,
        ['--join-short-rows', '--omit-error-rows'],
        'a,b,c\n\n1,cat\ndog,c\n3,b,c\n',
      );
      expect(result).toMatchObject({ exitCode: 0, stderr: '' });
      expect(result.stdout).toBe('a,b,c\n"\n1","cat\ndog",c\n3,b,c\n');
    });
  });

  describe('null values', () => {
    const input = 'station,reading\nA,12\nB,-999\nC,8\nD,-888\n';
    it.each([
      [['--null-value', '-999', '--null-value', '-888']],
      [['--null-value', '-999', '-888']],
      [['--null-value=-999', '--null-value=-888']],
    ])('treats negative codes as null with %j (csvkit#1416)', async (flags) => {
      const result = await runWithStdin(csvstat, ['-c', 'reading', '--sum', ...flags], input);
      expect(result).toMatchObject({ exitCode: 0, stdout: '20\n' });
    });

    it('does not take a file name as a value after --null-value=X', async () => {
      const path = await file('readings.csv', input);
      for (const argv of [
        ['--null-value=-999', '--null-value=-888', path],
        ['--null-value=-999', path, '--null-value', '-888'],
        ['--null-value=-999', '--null-value=-888', '--', path],
      ]) {
        const result = await runWithStdin(csvstat, ['-c', 'reading', '--sum', ...argv], '');
        expect(result).toMatchObject({ exitCode: 0, stdout: '20\n' });
      }
    });
  });

  it('keeps codes with underscores as text (csvkit#1246)', async () => {
    const result = await runWithStdin(csvjsonStream, [], 'name,code\nMHYS,100_1\nJABI,1030_11\n');
    expect(result.stdout).toBe(
      '[{"name": "MHYS", "code": "100_1"}, {"name": "JABI", "code": "1030_11"}]',
    );
  });

  describe('delimiter warnings', () => {
    it.each([
      ['one column', 'name\nAda\nBob\n', []],
      ['empty input', '', []],
      ['skipped lines', '# exported\nid,name\n1,Ada\n', ['-K', '1']],
    ])('stays quiet for %s', async (_title, input, flags) => {
      expect((await runWithStdin(csvlook, flags, input)).stderr).toBe('');
    });

    it('explains an ambiguous delimiter without source paths', async () => {
      const result = await runWithStdin(csvsort, [], 'a;b\n1;2;3\n');
      expect(result.stderr).toBe(
        'simple-csv-tools: warning: could not detect the delimiter, using ",". Set it with -d, or pass -y 0 to skip detection.\n',
      );
    });
  });
});
