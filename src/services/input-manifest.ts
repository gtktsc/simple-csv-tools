import { readFile, stat } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';

import { parseCsv, valueAt } from '@services/parsing/csv';
import type { InputManifest, ManifestInputSource } from '@services/types/input-manifest';

export type { InputManifest, ManifestInputSource } from '@services/types/input-manifest';

/**
 * Read and validate a manifest, resolving each source relative to its containing file.
 *
 * @param {{ path: string; pathColumn: string; metadata: readonly string[]; cwd: string }} options - Manifest path, selected columns, and working directory.
 * @returns {Promise<InputManifest>} Validated regular-file sources in manifest order.
 * @throws {Error} When manifest shape, headers, rows, or referenced files are invalid.
 */
export const readInputManifest = async (options: {
  readonly path: string;
  readonly pathColumn: string;
  readonly metadata: readonly string[];
  readonly cwd: string;
}): Promise<InputManifest> => {
  const manifestPath = resolve(options.cwd, options.path);
  let source: string;
  try {
    source = await readFile(manifestPath, 'utf8');
  } catch (error) {
    throw new Error(`cannot read input manifest: ${options.path}`, { cause: error });
  }
  const table = parseCsv(source, { delimiter: ',' });
  const requiredHeaders = [options.pathColumn, ...options.metadata];
  for (const header of requiredHeaders) {
    if (!table.headers.includes(header))
      throw new Error(`input manifest column is missing: ${header}`);
  }
  if (new Set(table.headers).size !== table.headers.length) {
    throw new Error('input manifest contains duplicate header names');
  }

  const sources: ManifestInputSource[] = [];
  for (const [index, row] of table.rows.entries()) {
    if (row.length > table.headers.length) {
      throw new Error(`input manifest row ${index + 2} contains fields outside the header`);
    }
    const pathValue = valueAt(row, table.headers.indexOf(options.pathColumn)).trim();
    if (pathValue === '' || pathValue === '-') {
      throw new Error(`input manifest row ${index + 2} has an invalid source path`);
    }
    const path = isAbsolute(pathValue) ? pathValue : resolve(dirname(manifestPath), pathValue);
    try {
      const information = await stat(path);
      if (!information.isFile()) throw new Error('not a regular file');
    } catch (error) {
      throw new Error(`input manifest source is missing: ${pathValue}`, { cause: error });
    }
    sources.push({
      path,
      manifestLine: index + 2,
      metadata: Object.fromEntries(
        options.metadata.map((header) => [header, valueAt(row, table.headers.indexOf(header))]),
      ),
    });
  }
  return { path: manifestPath, metadataHeaders: [...options.metadata], sources };
};
