import fs, { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { loadNodeSqlite } from '@adapters/sql/sqlite';
import { sql2csv, sql2csvStream } from '@cli/commands/sql2csv';
import { readQuery } from '@cli/commands/sql2csv/query';
import { collectCliStreamResult } from '@cli/run';

type MockExternalCell = string | number | boolean | bigint | Date | Buffer | null;

type MockExternalResult = {
  headers: string[];
  rows: MockExternalCell[][];
};

type MockExternalEvent =
  { kind: 'headers'; headers: string[] } | { kind: 'row'; row: MockExternalCell[] };

type ExternalExecuteCall = {
  connectionString: string;
  engineOptions: unknown;
  query: string;
};

type ExternalStreamCall = {
  executionOptions: unknown;
} & ExternalExecuteCall;

type Sql2csvMockState = {
  executeCalls: ExternalExecuteCall[];
  executeError: Error | undefined;
  externalEvents: MockExternalEvent[];
  externalResult: MockExternalResult | undefined;
  sqliteAvailable: boolean;
  streamCalls: ExternalStreamCall[];
  streamError: Error | undefined;
};

const state = vi.hoisted<Sql2csvMockState>(() => ({
  executeCalls: [],
  executeError: undefined,
  externalEvents: [],
  externalResult: undefined,
  sqliteAvailable: true,
  streamCalls: [],
  streamError: undefined,
}));

vi.mock('@adapters/sql/sqlite', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@adapters/sql/sqlite')>();
  return {
    ...actual,
    loadNodeSqlite: () =>
      state.sqliteAvailable ? actual.loadNodeSqlite() : Promise.resolve(undefined),
  };
});

vi.mock('@adapters/sql/backends', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@adapters/sql/backends')>();
  return {
    ...actual,
    executeExternalSqlQuery: (
      connectionString: string,
      query: string,
      engineOptions: unknown,
    ): Promise<MockExternalResult | undefined> => {
      state.executeCalls.push({ connectionString, engineOptions, query });
      return state.executeError
        ? Promise.reject(state.executeError)
        : Promise.resolve(state.externalResult);
    },
    streamExternalSqlQuery: (
      connectionString: string,
      query: string,
      engineOptions: unknown,
      executionOptions: unknown,
    ): AsyncIterable<MockExternalEvent> => {
      state.streamCalls.push({ connectionString, engineOptions, executionOptions, query });
      return (async function* streamEvents() {
        for (const event of state.externalEvents) {
          yield event;
        }
        if (state.streamError) {
          throw state.streamError;
        }
      })();
    },
  };
});

const context = { cwd: process.cwd(), env: {} };

describe('sql2csv edge behavior', () => {
  beforeEach(() => {
    state.executeCalls = [];
    state.executeError = undefined;
    state.externalEvents = [];
    state.externalResult = undefined;
    state.sqliteAvailable = true;
    state.streamCalls = [];
    state.streamError = undefined;
  });

  it('serializes SQL NULL and binary cells', async () => {
    const result = await sql2csv(
      ['--query', "select null as missing, x'610a27ff' as payload"],
      context,
    );

    expect(result.stdout).toBe('missing,payload\n,"b""a\\n\'\\xff"""\n');
  });

  it('chooses a single-quoted byte literal when both quote characters occur', async () => {
    const result = await sql2csv(['--query', "select x'2722' as payload"], context);

    expect(result.stdout).toBe('payload\n"b\'\\\'""\'"\n');
  });

  it('redacts credentials from unsupported SQLAlchemy connection strings', async () => {
    await expect(
      sql2csv(
        [
          '--db',
          'duckdb://analyst:supersecret@db.example:4321/example?mode=readonly',
          '--query',
          'select 1',
        ],
        context,
      ),
    ).rejects.toThrow(
      'Unsupported SQLAlchemy connection string: duckdb://db.example:4321/example?mode=readonly',
    );
  });

  it('serializes buffered external rows and forwards engine options', async () => {
    state.externalResult = {
      headers: ['value', 'missing', 'payload', 'enabled', 'created_at'],
      rows: [['a,b', null, Buffer.from([0x78, 0x0a]), true, new Date('2024-01-02T03:04:05.000Z')]],
    };

    const result = await sql2csv(
      [
        '--db',
        'oracle://localhost/XEPDB1',
        '--engine-option',
        'thick_mode',
        "{'lib_dir': '/opt/oracle'}",
        '--query',
        'select values',
      ],
      context,
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout:
        'value,missing,payload,enabled,created_at\n"a,b",,b\'x\\n\',True,2024-01-02 03:04:05\n',
      stderr: '',
    });
    expect(state.executeCalls).toEqual([
      {
        connectionString: 'oracle://localhost/XEPDB1',
        engineOptions: { thickMode: { lib_dir: '/opt/oracle' } },
        query: 'select values',
      },
    ]);
  });

  it('numbers headerless buffered external rows', async () => {
    state.externalResult = { headers: ['value'], rows: [[1], [2]] };

    const base = ['--db', 'mysql://localhost/example', '--query', 'select value'];
    const [plain, numbered, headered] = await Promise.all([
      sql2csv(['--no-header-row', ...base], context),
      sql2csv(['--no-header-row', '--linenumbers', ...base], context),
      sql2csv(['--linenumbers', ...base], context),
    ]);

    expect(plain.stdout).toBe('1\n2\n');
    expect(numbered.stdout).toBe('line_number,1\n1,2\n');
    expect(headered.stdout).toBe('line_number,value\n1,1\n2,2\n');
  });

  it('returns no output when an external statement has no result set', async () => {
    state.externalResult = undefined;

    await expect(
      sql2csv(
        ['--db', 'mssql://localhost/example', '--query', 'create table t (value integer)'],
        context,
      ),
    ).resolves.toEqual({ exitCode: 0, stdout: '', stderr: '' });
  });

  it('streams external rows with resolved execution options', async () => {
    state.externalEvents = [
      { kind: 'headers', headers: ['value', 'missing'] },
      { kind: 'row', row: [1, null] },
    ];

    const result = await collectCliStreamResult(
      sql2csvStream(
        [
          '--db',
          'postgresql://localhost/example',
          '--engine-option',
          'echo',
          'False',
          '--execution-option',
          'yield_per',
          '2',
          '--linenumbers',
          '--query',
          ' SELECT 1; ',
        ],
        context,
      ),
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout: 'line_number,value,missing\n1,1,\n',
      stderr: '',
    });
    expect(state.streamCalls).toEqual([
      {
        connectionString: 'postgresql://localhost/example',
        engineOptions: {},
        executionOptions: {
          batchSize: 2,
          noParameters: true,
          streamResults: true,
        },
        query: ' SELECT 1; ',
      },
    ]);
  });

  it('suppresses streamed external headers', async () => {
    state.externalEvents = [
      { kind: 'headers', headers: ['value'] },
      { kind: 'row', row: [2] },
    ];

    const base = ['--db', 'mysql://localhost/example', '--query', 'select value'];
    const [headered, headerless] = await Promise.all([
      collectCliStreamResult(sql2csvStream(base, context)),
      collectCliStreamResult(sql2csvStream(['--no-header-row', ...base], context)),
    ]);

    expect(headered.stdout).toBe('value\n2\n');
    expect(headerless.stdout).toBe('2\n');
  });

  it.each(['select 1; select 2', 'update example set value = 1'])(
    'buffers non-streamable PostgreSQL query: %s',
    async (query) => {
      state.externalResult = { headers: ['value'], rows: [[3]] };

      const result = await collectCliStreamResult(
        sql2csvStream(['--db', 'postgresql://localhost/example', '--query', query], context),
      );

      expect(result.stdout).toBe('value\n3\n');
      expect(state.streamCalls).toHaveLength(0);
      expect(state.executeCalls).toHaveLength(1);
    },
  );

  it('propagates external stream failures', async () => {
    state.streamError = new Error('external stream failed');

    await expect(
      collectCliStreamResult(
        sql2csvStream(['--db', 'mysql://localhost/example', '--query', 'select value'], context),
      ),
    ).rejects.toThrow('external stream failed');
  });

  it('evaluates fallback literal expressions when node:sqlite is unavailable', async () => {
    state.sqliteAvailable = false;

    const result = await sql2csv(
      [
        '--query',
        "select lower('ABC') as lower_value, upper('abc') as upper_value, " +
          "coalesce(null, 'x') as chosen, coalesce(null, null) as absent, " +
          '1 + 2 as sum, \'a\'\'b\' as single_quote, "a""b" as double_quote, ' +
          "'a' || '-' || 'b' as joined, 7 bare, null as nil",
      ],
      context,
    );

    expect(result.stdout).toBe(
      'lower_value,upper_value,chosen,absent,sum,single_quote,double_quote,joined,bare,nil\n' +
        'abc,ABC,x,,3,a\'b,"a""b",a-b,7,\n',
    );
  });

  it('parses quoted, bracketed, implicit, and expression headers in fallback mode', async () => {
    state.sqliteAvailable = false;

    const result = await sql2csv(
      ['--query', 'select 1 as "my ""col""", 2 as [bracket]]col], 3 implicit, 4'],
      context,
    );

    expect(result.stdout).toBe('"my ""col""",bracket]col,implicit,4\n1,2,3,4\n');
  });

  it('keeps commas inside fallback functions and literals', async () => {
    state.sqliteAvailable = false;

    const result = await sql2csv(
      ['--query', "select coalesce(null, lower('A,B')) as value, 'x,y' as text"],
      context,
    );

    expect(result.stdout).toBe('value,text\n"a,b","x,y"\n');
  });

  it('deduplicates UNION while retaining UNION ALL rows in fallback mode', async () => {
    state.sqliteAvailable = false;

    const [distinct, all] = await Promise.all([
      sql2csv(
        ['--query', 'select 1 as value union select 1 as value union all select 2 as value'],
        context,
      ),
      sql2csv(['--query', 'select 1 as value union all select 1 as value'], context),
    ]);

    expect(distinct.stdout).toBe('value\n1\n2\n');
    expect(all.stdout).toBe('value\n1\n1\n');
  });

  it('applies fallback WHERE truthiness', async () => {
    state.sqliteAvailable = false;

    const results = await Promise.all(
      ['1 = 1', '1 = 2', 'null', '0', '2', "'text'", 'null = null'].map((where) =>
        sql2csv(['--query', `select 1 as value where ${where}`], context),
      ),
    );

    expect(results.map((result) => result.stdout)).toEqual([
      'value\n1\n',
      'value\n',
      'value\n',
      'value\n',
      'value\n1\n',
      'value\n1\n',
      'value\n',
    ]);
  });

  it('supports fallback line numbers with and without headers', async () => {
    state.sqliteAvailable = false;
    const query = 'select 1 as value union all select 2 as value';

    const [headered, headerless, plain] = await Promise.all([
      sql2csv(['--linenumbers', '--query', query], context),
      sql2csv(['--no-header-row', '--linenumbers', '--query', query], context),
      sql2csv(['--no-header-row', '--query', query], context),
    ]);

    expect(headered.stdout).toBe('line_number,value\n1,1\n2,2\n');
    expect(headerless.stdout).toBe('line_number,1\n1,2\n');
    expect(plain.stdout).toBe('1\n2\n');
  });

  it('returns empty fallback output when headerless WHERE excludes every row', async () => {
    state.sqliteAvailable = false;

    const result = await sql2csv(
      ['--no-header-row', '--query', 'select 1 as value where 0'],
      context,
    );

    expect(result.stdout).toBe('');
  });

  it('rejects unsupported fallback SQL', async () => {
    state.sqliteAvailable = false;

    await expect(sql2csv(['--query', 'delete from example'], context)).rejects.toMatchObject({
      exitCode: 2,
    });
  });

  it('preserves declared SQLite numeric and binary types in buffered and streamed output', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'sql2csv-types-'));
    const databasePath = join(directory, 'typed.db');
    try {
      const sqlite = await loadNodeSqlite();
      if (!sqlite) throw new Error('node:sqlite unavailable');
      const database = new sqlite.DatabaseSync(databasePath);
      database.exec(
        'CREATE TABLE typed (' +
          'numeric_value NUMERIC, real_value REAL, decimal_value DECIMAL(4,2), ' +
          'integer_value INTEGER, blob_value BLOB, missing TEXT); ' +
          "INSERT INTO typed VALUES (1, 1, 1, 1, x'5c0d0941', NULL);",
      );
      database.close();

      const argv = [
        '--db',
        `sqlite:///${databasePath}`,
        '--query',
        'select numeric_value, real_value, decimal_value, integer_value, blob_value, missing from typed',
      ];
      const [
        buffered,
        bufferedPlain,
        bufferedNumbered,
        bufferedHeadered,
        streamed,
        streamedHeadered,
      ] = await Promise.all([
        sql2csv(argv, context),
        sql2csv(['--no-header-row', ...argv], context),
        sql2csv(['--no-header-row', '--linenumbers', ...argv], context),
        sql2csv(['--linenumbers', ...argv], context),
        collectCliStreamResult(
          sql2csvStream(['--no-header-row', '--linenumbers', ...argv], context),
        ),
        collectCliStreamResult(sql2csvStream(['--linenumbers', ...argv], context)),
      ]);

      expect(buffered.stdout).toBe(
        'numeric_value,real_value,decimal_value,integer_value,blob_value,missing\n' +
          "1.0,1.0,1.0,1,b'\\\\\\r\\tA',\n",
      );
      expect(bufferedPlain.stdout).toBe("1.0,1.0,1.0,1,b'\\\\\\r\\tA',\n");
      expect(bufferedNumbered.stdout).toBe("line_number,1.0,1.0,1.0,1,b'\\\\\\r\\tA',\n");
      expect(bufferedHeadered.stdout).toBe(
        'line_number,numeric_value,real_value,decimal_value,integer_value,blob_value,missing\n' +
          "1,1.0,1.0,1.0,1,b'\\\\\\r\\tA',\n",
      );
      expect(streamed.stdout).toBe("line_number,1.0,1.0,1.0,1,b'\\\\\\r\\tA',\n");
      expect(streamedHeadered.stdout).toBe(
        'line_number,numeric_value,real_value,decimal_value,integer_value,blob_value,missing\n' +
          "1,1.0,1.0,1.0,1,b'\\\\\\r\\tA',\n",
      );
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it('reports SQLite query failures from buffered and streaming execution', async () => {
    await expect(sql2csv(['--query', 'select from'], context)).rejects.toMatchObject({
      exitCode: 1,
    });

    await expect(
      collectCliStreamResult(sql2csvStream(['--query', 'select from'], context)),
    ).rejects.toMatchObject({ exitCode: 1 });
  });

  it('returns an empty stream for a blank query', async () => {
    await expect(
      collectCliStreamResult(sql2csvStream(['--query', '   '], context)),
    ).resolves.toEqual({ exitCode: 0, stdout: '', stderr: '' });
  });

  it('returns empty buffered output when stdin is unavailable', async () => {
    await expect(sql2csv([], context)).resolves.toEqual({
      exitCode: 0,
      stdout: '',
      stderr: '',
    });
  });

  it('reads direct stdin without invoking the stdin callback', async () => {
    let callbackCalled = false;
    const result = await sql2csv([], {
      ...context,
      stdin: 'select 8 as value',
      readStdin: () => {
        callbackCalled = true;
        return Promise.resolve('select 9 as value');
      },
    });

    expect(callbackCalled).toBe(false);
    expect(result.stdout).toBe('value\n8\n');
  });

  it('decodes relative Latin-1 and absolute BOM-prefixed UTF-16 query files', async () => {
    state.sqliteAvailable = false;
    const directory = await mkdtemp(join(tmpdir(), 'sql2csv-input-'));
    const latinPath = join(directory, 'latin.sql');
    const utf16Path = join(directory, 'utf16.sql');
    const utf8Path = join(directory, 'utf8.sql');
    try {
      await Promise.all([
        writeFile(latinPath, Buffer.from("select 'é' as word", 'latin1')),
        writeFile(
          utf16Path,
          Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('select 9 as value', 'utf16le')]),
        ),
        writeFile(utf8Path, '\uFEFFselect 10 as value'),
      ]);

      const [latin, utf16] = await Promise.all([
        sql2csv(['--encoding', 'latin1', 'latin.sql'], { ...context, cwd: directory }),
        sql2csv(['--encoding', 'utf16le', utf16Path], context),
      ]);

      expect(latin.stdout).toBe('word\né\n');
      expect(utf16.stdout).toBe('value\n9\n');
      await expect(readQuery(utf8Path, context)).resolves.toBe('select 10 as value');
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it('reports missing files, directories, and unknown encodings', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'sql2csv-errors-'));
    const queryPath = join(directory, 'query.sql');
    try {
      await writeFile(queryPath, 'select 1');

      await expect(sql2csv(['missing.sql'], { ...context, cwd: directory })).rejects.toThrow(
        "FileNotFoundError: [Errno 2] No such file or directory: 'missing.sql'",
      );
      await expect(sql2csv([directory], context)).rejects.toThrow(
        `IsADirectoryError: [Errno 21] Is a directory: '${directory}'`,
      );
      await expect(sql2csv(['--encoding', 'not-a-codec', queryPath], context)).rejects.toThrow(
        'LookupError: unknown encoding: not-a-codec',
      );
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it('preserves unexpected filesystem failures when reading query files', async () => {
    const failure = Object.assign(new Error('query read failed'), { code: 'EIO' });
    const readFile = vi.spyOn(fs, 'readFile').mockRejectedValueOnce(failure);
    syncBuiltinESMExports();
    try {
      await expect(readQuery('query.sql', context)).rejects.toBe(failure);
    } finally {
      readFile.mockRestore();
      syncBuiltinESMExports();
    }
  });

  it('reads one-shot stdin once when streaming falls back to buffered execution', async () => {
    state.sqliteAvailable = false;
    let reads = 0;

    const result = await collectCliStreamResult(
      sql2csvStream(['--execution-option', 'stream_results', 'False'], {
        ...context,
        readStdin: () => Promise.resolve(reads++ === 0 ? 'select 7 as value' : undefined),
      }),
    );

    expect(reads).toBe(1);
    expect(result).toEqual({ exitCode: 0, stdout: 'value\n7\n', stderr: '' });
  });
});
