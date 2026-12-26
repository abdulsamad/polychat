import { answerParquet, type ParquetRequest } from './answer';

self.onmessage = ({ data }: MessageEvent<ParquetRequest>) => {
  void answerParquet(data).then((result) => self.postMessage(result));
};
