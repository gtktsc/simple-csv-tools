import type { CliSnapshotExample } from '@csv-types/examples';

const sanitizeSnapshotTitle = (title: string): string => {
  return title
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
};

/** Return grouped path below the dedicated CLI snapshot root. */
export const getSnapshotRelativePath = (example: CliSnapshotExample): string => {
  const filename = sanitizeSnapshotTitle(example.title);
  if (filename === '') {
    throw new Error('Snapshot title must contain a filename-safe character');
  }

  return `${example.command}/${filename}.txt`;
};

/** Reject examples whose normalized snapshot paths collide. */
export const assertUniqueSnapshotPaths = (examples: readonly CliSnapshotExample[]): void => {
  const paths = new Map<string, string>();
  for (const example of examples) {
    const relativePath = getSnapshotRelativePath(example);
    const previousTitle = paths.get(relativePath);
    if (previousTitle !== undefined) {
      throw new Error(
        `Snapshot path collision: "${previousTitle}" and "${example.title}" both map to "${relativePath}"`,
      );
    }
    paths.set(relativePath, example.title);
  }
};
