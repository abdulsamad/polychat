import { readFileText, type FileTextRequest, type FileTextResult } from './read';

self.onmessage = ({ data }: MessageEvent<FileTextRequest>) => {
  void readFileText(data)
    .catch((): FileTextResult => ({ problem: 'damaged' }))
    .then((result) => self.postMessage(result));
};
