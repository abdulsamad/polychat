// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  describeColumn,
  describeFailure,
  describeFinding,
  describePart,
  describeSize,
} from '../data-check/describe';
import type { DataCheck } from '../data-check/types';
import { answerParquet, type ParquetPreviewResult } from './answer';
import { parquetSamples } from './samples.test-helper';

type Sample = keyof typeof parquetSamples;

const toFile = (content: string | Uint8Array<ArrayBuffer>) =>
  new Blob([typeof content === 'string' ? Buffer.from(content, 'base64') : content]);
const preview = async (file: Blob | string, maxChars = 4_000) => {
  const request = { kind: 'parquet-preview', file, maxChars, isTouch: false } as const;
  return (await answerParquet(request)) as ParquetPreviewResult;
};
const read = async (sample: Sample, maxChars?: number) => {
  const result = await preview(toFile(parquetSamples[sample]), maxChars);
  assert.ok('preview' in result, JSON.stringify(result));
  return result.preview;
};
const check = async (sample: Sample): Promise<DataCheck> => {
  const file = toFile(parquetSamples[sample]);
  const result = await answerParquet({ kind: 'parquet', file, size: file.size });
  assert.ok('check' in result, JSON.stringify(result));
  return result.check;
};

test('a file from pandas shows its types and values as pandas has them', async () => {
  assert.equal(
    (await read('pandas')).text,
    `Columns and their types:
id: int64
small: int64
price: double
ok: bool
shop: string
size: category
at: timestamp[us]
there: timestamp[us, Europe/Berlin]
took: duration[us]
__index_level_0__: int64 (index)

All rows, as CSV:
id,small,price,ok,shop,size,at,there,took,__index_level_0__
9007199254740993,1,0.1,True,Oslo,S,2024-03-30 12:30:00,2024-03-30 12:30:00+01:00,0 days 01:00:00,10
9007199254740994,,,False,,M,,,,20
-5,3,inf,True,NA,,2024-04-01 00:00:00.123456,2024-04-01 00:00:00.123456+02:00,2 days 00:00:00,40`
  );
});

test('the types only Arrow has are shown too', async () => {
  assert.equal(
    (await read('arrow')).text.split('CSV:\n')[1],
    `amount,day,clock,huge,raw,tags,place,half
12345678901234567.89,1969-12-31,09:05:00,18446744073709551615,[2 bytes],"[""a"", null]","{""city"": ""Oslo"", ""zip"": 1}",10.296875
,2024-02-29,,0,,[],,0.5`
  );
});

test('every way of packing and encoding reads the same', async () => {
  const plain = await read('none', 100_000);
  assert.equal(plain.isWhole, true);
  assert.match(plain.text, /\n199,49\.75,name 199,False\n200,50,name 200,True\n/);
  for (const sample of ['snappy', 'gzip', 'zstd', 'brotli', 'lz4'] as const)
    assert.equal((await read(sample, 100_000)).text, plain.text, sample);
});

test('what is left out is said', async () => {
  const { text, isWhole, rows } = await read('none', 500);
  assert.deepEqual([isWhole, rows, text.length <= 500], [false, 300, true]);
  assert.match(text, /The first \d+ rows of 300, as CSV:/);
  assert.match((await read('pandas', 60)).text, /\n\[8 more columns\]\n/);
  assert.match((await read('empty')).text, /n: int64\n[^]*\n\[It has no rows\.\]$/);
});

test('files from Polars and DuckDB open', async () => {
  assert.match((await read('polars')).text, /color,n\nred,1\nblue,2\n,3$/);
  assert.match(
    (await read('duckdb')).text,
    /id: uuid\n[^]*2024-01-01 00:00:00\+00:00,00000000-0000-0000-0000-000000000001$/
  );
});

test('a data URL is read as the file is', async () => {
  const url = `data:application/vnd.apache.parquet;base64,${parquetSamples.none}`;
  assert.deepEqual(await preview(url), { preview: await read('none') });
});

test('a small file can not unpack without end', async () => {
  assert.match((await read('bomb')).text, /\[The rows are too large to show\.\]$/);
  const file = toFile(parquetSamples.bomb);
  assert.deepEqual(await answerParquet({ kind: 'parquet', file, size: file.size }), {
    failure: 'too-big',
  });
  // As JavaScript keeps the one text once, a million of it is no trouble.
  assert.equal((await check('repeated')).rows, 1_000_000);
});

/** A list whose one row goes on over many pages of ten million values, in 40 bytes each. */
const makeEndlessList = (pages: number) => {
  const VALUES = 10_000_000;
  const whole = (value: number): number[] =>
    value > 127 ? [(value & 127) | 128, ...whole(Math.floor(value / 128))] : [value];
  type Field = [id: number, type: number, bytes: number[]];
  const struct = (...fields: Field[]) => {
    let last = 0;
    const bytes = fields.flatMap(([id, type, value]) => {
      const start = ((id - last) << 4) | type;
      last = id;
      return [start, ...value];
    });
    return [...bytes, 0];
  };
  const int = (id: number, value: number, type = 5): Field => [id, type, whole(value * 2)];
  const long = (id: number, value: number) => int(id, value, 6);
  const text = (id: number, value: string): Field => [id, 8, [value.length, ...Buffer.from(value)]];
  const list = (id: number, type: number, ...items: number[][]): Field => [
    id,
    9,
    [(items.length << 4) | type, ...items.flat()],
  ];
  const levels = (...runs: [count: number, level: number][]) => {
    const bytes = runs.flatMap(([count, level]) => [...whole(count * 2), level]);
    return [bytes.length, 0, 0, 0, ...bytes];
  };
  const page = (...starts: [number, number][]) => {
    const body = [...levels(...starts), ...levels([VALUES, 1]), 0];
    const about = struct(int(1, VALUES), int(2, 8), int(3, 3), int(4, 3));
    const header = struct(int(1, 0), int(2, body.length), int(3, body.length), [5, 12, about]);
    return [...header, ...body];
  };
  const dictionary = [
    ...struct(int(1, 2), int(2, 8), int(3, 8), [7, 12, struct(int(1, 1), int(2, 0))]),
    ...[7, 0, 0, 0, 0, 0, 0, 0],
  ];
  const chunk = [
    ...dictionary,
    ...page([1, 0], [VALUES - 1, 1]),
    ...Array.from({ length: pages - 1 }, () => page([VALUES, 1])).flat(),
  ];
  const column = struct(
    int(1, 2),
    list(2, 5, whole(16)),
    list(3, 8, [1, ...Buffer.from('v')]),
    int(4, 0),
    long(5, VALUES * pages),
    long(6, chunk.length),
    long(7, chunk.length),
    long(9, 4 + dictionary.length),
    long(11, 4)
  );
  const group = struct(
    list(1, 12, struct(long(2, 4), [3, 12, column])),
    long(2, chunk.length),
    long(3, 1)
  );
  const footer = struct(
    int(1, 1),
    list(2, 12, struct(text(4, 'root'), int(5, 1)), struct(int(1, 2), int(3, 2), text(4, 'v'))),
    long(3, 1),
    list(4, 12, group)
  );
  const mark = [...Buffer.from('PAR1')];
  return Uint8Array.from([
    ...mark,
    ...chunk,
    ...footer,
    ...[footer.length & 255, footer.length >> 8, 0, 0],
    ...mark,
  ]);
};

test('values count towards the limit, not only the bytes they are packed in', async () => {
  const run = (pages: number, isTouch: boolean) => {
    const file = toFile(makeEndlessList(pages));
    assert.ok(file.size < 2_000);
    return answerParquet({ kind: 'parquet', file, size: file.size, isTouch });
  };
  // It is a file like any other as long as there is room.
  const fits = await run(1, false);
  assert.deepEqual('check' in fits && [fits.check.rows, fits.check.columns[0].type], [1, 'list']);
  assert.deepEqual(await run(20, false), { failure: 'too-big' });
  assert.deepEqual(await run(8, true), { failure: 'too-big' });
  const shown = await preview(toFile(makeEndlessList(20)));
  assert.match('preview' in shown ? shown.preview.text : '', /v: list\n\n\[The rows are too large/);
});

test('two columns can share a name', async () => {
  assert.match((await read('sameName')).text, /\na: int64\na: string\n[^]*\na,a\n1,b$/);
  assert.deepEqual(
    (await check('sameName')).columns.map(({ type }) => type),
    ['number', 'text']
  );
});

test('a file that can not be opened says why', async () => {
  const whole = Buffer.from(parquetSamples.none, 'base64');
  const failures = [
    [new Uint8Array(), 'empty'],
    [Buffer.from('id,name\n1,a\n2,b\n'), 'not-parquet'],
    [whole.subarray(0, 2_000), 'damaged'],
    [
      Buffer.concat([whole.subarray(0, 4), Buffer.alloc(3_000, 255), whole.subarray(3_004)]),
      'damaged',
    ],
    [Buffer.from(parquetSamples.locked, 'base64'), 'encrypted'],
    [Buffer.from(parquetSamples.lockedColumn, 'base64'), 'encrypted'],
  ] as const;
  for (const [content, failure] of failures)
    assert.deepEqual(await preview(toFile(Uint8Array.from(content))), { failure });
});

test('no change of its bytes gets past the checks', async () => {
  let seed = 7;
  const random = (below: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
    return Math.floor((seed / 2 ** 31) * below);
  };
  for (const sample of ['pandas', 'arrow', 'none', 'zstd'] as const) {
    for (let at = 0; at < 100; at += 1) {
      const bytes = Uint8Array.from(Buffer.from(parquetSamples[sample], 'base64'));
      for (let change = 0; change < 3; change += 1)
        bytes[4 + random(bytes.length - 8)] = random(256);
      const file = toFile(bytes);
      const results = [
        await preview(file),
        await answerParquet({ kind: 'parquet', file, size: file.size }),
      ];
      for (const result of results)
        assert.ok(!('failure' in result) || typeof result.failure === 'string');
    }
  }
});

test('the check counts as pandas does', async () => {
  const { rows, columnCount, columns, sameRows } = await check('pandas');
  assert.deepEqual([rows, columnCount, sameRows], [3, 9, 0]);
  assert.deepEqual(
    columns.map(({ name, missing, distinct }) => [name, missing, distinct]),
    [
      ['id', 0, 3],
      ['small', 1, 2],
      ['price', 1, 2],
      ['ok', 0, 2],
      ['shop', 1, 2],
      ['size', 1, 2],
      ['at', 1, 2],
      ['there', 1, 2],
      ['took', 1, 2],
    ]
  );
  const { columns: other } = await check('arrow');
  assert.deepEqual(
    other.slice(4, 7).map(({ type, missing }) => [type, missing]),
    [
      ['binary', 1],
      ['list', 0],
      ['list', 1],
    ]
  );
  const numbers = (await check('none')).columns.find(({ name }) => name === 'f')?.numbers;
  assert.deepEqual([numbers?.min, numbers?.median, numbers?.q3], [0, 37.375, 56.0625]);
});

test('infinite numbers are numbers, as in pandas', async () => {
  const [column] = (await check('odd')).columns;
  assert.deepEqual([column.type, column.missing, column.distinct], ['number', 0, 4]);
  const { min, max, median, q1, q3, mean, bins, leftOut } = column.numbers!;
  assert.deepEqual([min, max, median, q1, q3, mean], [1, Infinity, 2.5, 1.75, Infinity, Infinity]);
  assert.deepEqual([bins.reduce((sum, { count }) => sum + count, 0), leftOut], [3, 1]);
  assert.doesNotMatch(describeColumn(column, 4).join(), /NaN|Average/);
});

test('empty text and dates kept as text are called what they are', async () => {
  const { columns, findings, source } = await check('odd');
  assert.deepEqual(columns[1].values?.[0], { text: '(empty text)', count: 2 });
  const dates = findings.find(({ kind }) => kind === 'date-text')!;
  assert.match(
    describeFinding(dates, source).why,
    /so a program has to turn them into dates first/
  );
  const [item] = dates.items;
  assert.match(
    describeFinding({ ...dates, items: [item, { ...item, areSortable: false }] }, source).why,
    /sorting them may go wrong/
  );
});

test('a part of a file is told from the whole of it', async () => {
  const whole = await check('odd');
  assert.equal(describeSize(whole), '4 rows, 4 columns');
  const part = { ...whole, allRows: 900_000, rows: 285_714, share: 0.317, rowLabels: ['store'] };
  assert.equal(describeSize(part), '900,000 rows, 4 columns');
  assert.equal(
    describePart(part),
    'To stay fast, this check read only the first 285,714 rows (32%). Everything here is about that part. Your whole file is still attached. Python isn\'t limited to this part. "store" labels the rows, as pandas saved it, so it isn\'t counted or checked as a column.'
  );
  // The parts of the file don't agree on how many it has.
  const unsure = { ...part, allRows: undefined, share: 0 };
  assert.equal(describeSize(unsure), 'First 285,714 rows, 4 columns');
  assert.match(describePart(unsure), /only the first 285,714 rows\. Everything/);
  // Python can turn down what is large once unpacked, so nothing promises that it reads all of it.
  assert.match(describeFailure('too-big', false, 'parquet').detail, /Python may still be able to/);
});
