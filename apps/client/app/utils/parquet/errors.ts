/** Something else under this name. */
export class NotParquetError extends Error {}
export class EmptyParquetError extends Error {}
export class EncryptedParquetError extends Error {}
export class DamagedParquetError extends Error {}
/** More than there is room for here. Python may still open it. */
export class LargeParquetError extends Error {}

export type ParquetProblem = 'empty' | 'encrypted' | 'not-parquet' | 'too-big' | 'damaged';

export const toProblem = (error: unknown): ParquetProblem =>
  error instanceof EmptyParquetError
    ? 'empty'
    : error instanceof EncryptedParquetError
      ? 'encrypted'
      : error instanceof NotParquetError
        ? 'not-parquet'
        : error instanceof LargeParquetError
          ? 'too-big'
          : 'damaged';
