import type { Example } from '@csv-types/examples';
import { parseCsv, stringifyCsv } from '@services/csv';
import { parseCsvObjects } from '@services/csv-objects';

const SOURCE_CSV = 'name,score\nAda,10\nGrace,12\n';

/** Filter parsed rows and serialize them back to CSV. */
export const csvRowsExample: Example = {
  title: 'CSV rows: filter and write',
  description: 'Read CSV text, filter records, and write valid CSV output.',
  render: () => {
    const [header = [], ...rows] = parseCsv(SOURCE_CSV);
    const passingRows = rows.filter((row) => Number(row[1]) >= 12);

    return stringifyCsv([header, ...passingRows]);
  },
};

/** Read header-keyed dictionary rows. */
export const dictionaryRowsExample: Example = {
  title: 'Dictionary rows',
  description: 'Iterate CSV records as objects keyed by header name.',
  render: () =>
    parseCsvObjects(SOURCE_CSV)
      .map((row) => {
        const name = row.name;
        const score = row.score;
        if (typeof name !== 'string' || typeof score !== 'string') {
          throw new TypeError('Expected scalar name and score fields');
        }

        return `${name}: ${score}`;
      })
      .join('\n'),
};
