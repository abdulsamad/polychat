import { checkTable } from '../data-check/profile';
import type { DataCheckRequest, DataCheckResult } from '../data-check/types';
import { toProblem, type ParquetProblem } from './errors';
import { readParquetPreview, type ParquetPreview } from './preview';
import { readParquetTable } from './table';

export interface ParquetPreviewRequest {
  kind: 'parquet-preview';
  /** The file, or its data URL. */
  file: Blob | string;
  maxChars: number;
  /** A worker can't tell. */
  isTouch: boolean;
}

export type ParquetRequest = ParquetPreviewRequest | DataCheckRequest;

export type ParquetPreviewResult = { preview: ParquetPreview } | { failure: ParquetProblem };

/** Runs in parquet-worker.ts: a crafted file can take any time and memory, and a worker can be ended. */
export const answerParquet = async (
  request: ParquetRequest
): Promise<ParquetPreviewResult | DataCheckResult> => {
  try {
    if (request.kind === 'parquet-preview') {
      return { preview: await readParquetPreview(request.file, request.maxChars, request.isTouch) };
    }
    return { check: checkTable(await readParquetTable(request.file, request.isTouch)) };
  } catch (error) {
    return { failure: toProblem(error) };
  }
};
