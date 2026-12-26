import { readParquetTable } from '@/utils/parquet/table';
import { readTables, type ReadRequest } from './tables';

/** Apart from worker.ts, as what reads Parquet is several times the size of the rest. */
self.onmessage = ({ data }: MessageEvent<ReadRequest>) => {
  void readTables(data, readParquetTable).then((facts) => self.postMessage(facts));
};
