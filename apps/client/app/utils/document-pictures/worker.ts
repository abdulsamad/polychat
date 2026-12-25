import { drawPicture } from './draw';
import { readPictures, type PicturesRequest } from './read';

self.onmessage = ({ data }: MessageEvent<PicturesRequest>) => {
  void readPictures(data, drawPicture)
    .catch(() => undefined)
    .then((seen) => self.postMessage(seen));
};
