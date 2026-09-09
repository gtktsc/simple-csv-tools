import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { csvjoin } from '@cli/commands/csvjoin';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

const context = (stdin?: string) => ({ cwd: process.cwd(), env: {}, stdin });

const csvFiles = async (left: string, right: string): Promise<[string, string]> => {
  const directory = await mkdtemp(join(tmpdir(), 'csvjoin-matrix-'));
  directories.push(directory);
  const paths: [string, string] = [join(directory, 'left.csv'), join(directory, 'right.csv')];
  await Promise.all([writeFile(paths[0], left), writeFile(paths[1], right)]);
  return paths;
};

describe('csvjoin validation and header contracts', () => {
  it('rejects outer joins without columns while preserving requested BOM', async () => {
    const result = await csvjoin(['--outer', '--add-bom'], context('a\n1\n'));

    expect(result).toMatchObject({ exitCode: 2, stdout: '\uFEFF' });
    expect(result.stderr).toContain('You must provide join column names');
  });

  it('rejects simultaneous left and right joins', async () => {
    const result = await csvjoin(['--left', '--right', '-c', 'a'], context('a\n1\n'));

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('not valid to specify both a left and a right join');
  });

  it('rejects join-column counts that match neither one nor table count', async () => {
    const paths = await csvFiles('a\n1\n', 'a\n1\n');
    const result = await csvjoin(['-c', 'a,b,c', ...paths], context());

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('number of join column names must match');
  });

  it('attaches sniff warnings to row-shape validation errors', async () => {
    await expect(csvjoin([], context('a\n1,2\n'))).rejects.toThrow('Row 0 has 2 values');
  });

  it('renames headers repeatedly until the generated name is unused', async () => {
    const paths = await csvFiles('a,a2\n1,left\n', 'a\nright\n');
    const result = await csvjoin(paths, context());

    expect(result.stdout).toBe('a,a2,a2_2\nTrue,left,right\n');
    expect(result.stderr).toContain('DuplicateColumnWarning');
    expect(result.stderr).toContain('renamed to "a2_2"');
  });

  it('pads either side of sequential joins', async () => {
    const leftLonger = await csvFiles('a\n1\n2\n', 'b\nx\n');
    expect((await csvjoin(leftLonger, context())).stdout).toBe('a,b\n1,x\n2,\n');

    const rightLonger = await csvFiles('a\n1\n', 'b\nx\ny\n');
    expect((await csvjoin(rightLonger, context())).stdout).toBe('a,b\nTrue,x\n,y\n');
  });

  it('joins false boolean keys and keeps Decimal NaN keys unmatched', async () => {
    const booleans = await csvFiles('key,left\nFalse,L\n', 'key,right\nFalse,R\n');
    expect((await csvjoin(['-c', 'key', ...booleans], context())).stdout).toContain('False,L,R');

    const nan = await csvFiles('key,left\nNaN,L\n', 'key,right\nNaN,R\n');
    expect((await csvjoin(['-c', 'key', ...nan], context())).stdout).toBe('key,left,right\n');
  });
});
