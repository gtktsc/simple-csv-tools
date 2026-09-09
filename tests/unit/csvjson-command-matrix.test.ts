import { describe, expect, it } from 'vitest';

import { csvjson } from '@cli/commands/csvjson';

const context = (stdin: string) => ({ cwd: process.cwd(), env: {}, stdin });

describe('csvjson command failures', () => {
  it('returns argument validation errors before reading input', async () => {
    const result = await csvjson(['--lat', 'latitude'], context(''));

    expect(result).toMatchObject({ exitCode: 2, stdout: '' });
    expect(result.stderr).toContain('--lon is required');
  });

  it('reports missing key columns while preserving requested BOM', async () => {
    const result = await csvjson(['--key', 'missing', '--add-bom'], context('id,value\n1,a\n'));

    expect(result).toMatchObject({ exitCode: 1, stdout: '\uFEFF' });
    expect(result.stderr).toContain("KeyError: 'missing'");
  });

  it('rejects duplicate values in keyed output', async () => {
    const result = await csvjson(['--key', 'id'], context('id,value\n1,a\n1,b\n'));

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('ValueError: Value True is not unique in the key column');
  });

  it('normalizes non-CLI row-shape errors', async () => {
    const result = await csvjson([], context('id\n1,extra\n'));

    expect(result).toMatchObject({ exitCode: 1, stdout: '' });
    expect(result.stderr).toContain('Row 0 has 2 values');
  });

  it('handles empty streaming output and explicit stdin paths', async () => {
    const empty = await csvjson(['--stream'], context('id\n'));
    expect(empty).toMatchObject({ exitCode: 0, stdout: '' });

    const explicitStdin = await csvjson(['-'], context('id\n1\n'));
    expect(explicitStdin.exitCode).toBe(0);
  });
});
