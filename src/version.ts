import { readFileSync } from 'node:fs';

import type { PackageIdentity } from '@csv-types/version';

export type { PackageIdentity } from '@csv-types/version';

/**
 * Read and validate package identity from a metadata file.
 * @param {URL} url - Package metadata file URL.
 * @returns {PackageIdentity} Validated package name and version.
 */
export const readPackageIdentity = (url: URL): PackageIdentity => {
  const value: unknown = JSON.parse(readFileSync(url, 'utf8'));
  if (typeof value !== 'object' || value === null) {
    throw new Error('Package metadata must contain name and version');
  }

  const { name, version } = value as Record<string, unknown>;
  if (typeof name !== 'string' || typeof version !== 'string') {
    throw new Error('Package metadata must contain name and version');
  }
  return { name, version };
};

const identity = readPackageIdentity(new URL('../package.json', import.meta.url));

/** Published package name read from local metadata. */
export const PACKAGE_NAME = identity.name;
/** Published package version read from local metadata. */
export const VERSION = identity.version;
