import { readTables, type ReadRequest } from './tables';

self.onmessage = ({ data }: MessageEvent<ReadRequest>) => {
  void readTables(data).then((facts) => self.postMessage(facts));
};
