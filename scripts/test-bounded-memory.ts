import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const formatDecimal = (coefficient: bigint, scale: number): string => {
  const digits = coefficient.toString().padStart(scale + 1, '0');
  return scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
};
const inputMegabytes = Number(process.env.SIMPLE_CSV_BOUNDED_INPUT_MB ?? '80');
const heapMegabytes = Number(process.env.SIMPLE_CSV_BOUNDED_HEAP_MB ?? '64');
if (!Number.isInteger(inputMegabytes) || inputMegabytes <= heapMegabytes) {
  throw new Error('SIMPLE_CSV_BOUNDED_INPUT_MB must be an integer larger than the heap limit');
}
if (!Number.isInteger(heapMegabytes) || heapMegabytes < 32) {
  throw new Error('SIMPLE_CSV_BOUNDED_HEAP_MB must be an integer of at least 32');
}

type OutputDigest = { bytes: number; lines: number; sha256: string };

const runBounded = async (args: string[], input?: string): Promise<OutputDigest> => {
  const child = spawn(process.execPath, [`--max-old-space-size=${heapMegabytes}`, ...args], {
    cwd: root,
    env: process.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 120_000,
  });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8').slice(0, Math.max(0, 16_384 - stderr.length));
  });
  const completion = once(child, 'close') as Promise<[number | null, string | null]>;
  const feeding = input
    ? pipeline(createReadStream(input), child.stdin)
    : Promise.resolve(child.stdin.end());
  const digesting = async (): Promise<OutputDigest> => {
    const hash = createHash('sha256');
    let bytes = 0;
    let lines = 0;
    for await (const chunk of child.stdout) {
      const buffer = chunk as Buffer;
      bytes += buffer.length;
      for (const byte of buffer) if (byte === 0x0a) lines += 1;
      hash.update(buffer);
      // A slow consumer keeps backpressure active without retaining the output.
      await setTimeout(5);
    }
    return { bytes, lines, sha256: hash.digest('hex') };
  };
  try {
    const [completed, digest, fed] = await Promise.allSettled([completion, digesting(), feeding]);
    if (completed.status === 'rejected') throw completed.reason;
    const [exitCode, signal] = completed.value;
    if (exitCode !== 0) {
      throw new Error(`bounded-memory child exited ${exitCode ?? signal}: ${stderr}`);
    }
    if (digest.status === 'rejected') throw digest.reason;
    if (fed.status === 'rejected') throw fed.reason;
    return digest.value;
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await Promise.allSettled([completion, feeding]);
  }
};

const assertOutput = (name: string, actual: OutputDigest, expected: OutputDigest): void => {
  if (
    actual.bytes !== expected.bytes ||
    actual.lines !== expected.lines ||
    actual.sha256 !== expected.sha256
  ) {
    throw new Error(
      `${name} output mismatch: expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
    );
  }
  process.stdout.write(
    `bounded-memory ${name}: ${actual.bytes} bytes, ${actual.lines} lines, SHA-256 matched\n`,
  );
};

const directory = await mkdtemp(join(tmpdir(), 'simple-csv-bounded-'));
try {
  const input = join(directory, 'lines.csv');
  const schema = join(directory, 'lines.schema.json');
  const query = join(directory, 'report.sql');
  const output = join(directory, 'summary.csv');
  const apiScript = join(directory, 'stream-api.mjs');
  const targetBytes = inputMegabytes * 1024 * 1024;
  const amount = 1_234_567_890_123_456_789_012n;
  const cells = ['000000000001', '12345678901234567890.12', 'x'.repeat(4096)];
  const row = `${cells.join(',')}\n`;
  const batchRows = 16;
  const batch = row.repeat(batchRows);
  const expected = {
    original: createHash('sha256').update('id,amount,payload\n'),
    cut: createHash('sha256').update('amount,id,payload\n'),
    format: createHash('sha256').update('id;amount;payload\n'),
  };
  const cutBatch = `${[cells[1], cells[0], cells[2]].join(',')}\n`.repeat(batchRows);
  const formatBatch = `${cells.join(';')}\n`.repeat(batchRows);
  const handle = await open(input, 'wx', 0o600);
  let rows = 0;
  try {
    await handle.writeFile('id,amount,payload\n');
    while ((await handle.stat()).size < targetBytes) {
      await handle.writeFile(batch);
      expected.original.update(batch);
      expected.cut.update(cutBatch);
      expected.format.update(formatBatch);
      rows += batchRows;
    }
  } finally {
    await handle.close();
  }
  await writeFile(
    schema,
    `${JSON.stringify({
      id: { type: 'text' },
      amount: { type: 'decimal', scale: 2 },
      payload: { type: 'text' },
    })}\n`,
  );
  await writeFile(query, 'SELECT count(*) AS records, DECIMAL_SUM(amount) AS total FROM lines;\n');
  await writeFile(
    apiScript,
    `
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseCsvStream, stringifyCsvStream } from ${JSON.stringify(pathToFileURL(resolve(root, 'dist/index.js')).href)};

await pipeline(
  Readable.from(stringifyCsvStream(parseCsvStream(createReadStream(process.argv[2])))),
  process.stdout,
);
`,
  );

  const inputBytes = (await stat(input)).size;
  const unchanged = { bytes: inputBytes, lines: rows + 1, sha256: expected.original.digest('hex') };
  assertOutput('API parser/writer', await runBounded([apiScript, input]), unchanged);
  assertOutput(
    'CLI cut stdin',
    await runBounded(
      [resolve(root, 'dist/bin/csvcut.js'), '-c', 'amount,id,payload', '-d', ',', '-'],
      input,
    ),
    { ...unchanged, sha256: expected.cut.digest('hex') },
  );
  assertOutput(
    'CLI grep file',
    await runBounded([
      resolve(root, 'dist/bin/csvgrep.js'),
      '-c',
      'id',
      '-m',
      cells[0],
      '-d',
      ',',
      input,
    ]),
    unchanged,
  );
  assertOutput(
    'CLI format stdin',
    await runBounded([resolve(root, 'dist/bin/csvformat.js'), '-D', ';', '-d', ',', '-'], input),
    { ...unchanged, sha256: expected.format.digest('hex') },
  );

  const sqlOutput = await runBounded([
    resolve(root, 'dist/bin/csvsql.js'),
    input,
    '--schema',
    schema,
    '--tables',
    'lines',
    '--query-file',
    query,
    '--output',
    output,
  ]);
  if (sqlOutput.bytes !== 0) throw new Error('--output unexpectedly wrote to stdout');
  const expectedSummary = `records,total\n${rows},${formatDecimal(amount * BigInt(rows), 2)}\n`;
  const actual = await readFile(output, 'utf8');
  if (actual !== expectedSummary) throw new Error(`unexpected bounded-memory result: ${actual}`);
  process.stdout.write(
    `bounded-memory passed: API, cut, grep, format, SQLite; input=${inputBytes} bytes heap=${heapMegabytes} MB records=${rows}\n`,
  );
} finally {
  await rm(directory, { recursive: true });
}
