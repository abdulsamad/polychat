import { checkFile } from './check';
import type { DataCheckRequest } from './types';

self.onmessage = ({ data }: MessageEvent<DataCheckRequest>) => {
  void checkFile(data).then((result) => self.postMessage(result));
};
