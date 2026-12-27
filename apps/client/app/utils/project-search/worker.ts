import { findPassages, type SearchRequest } from './passages';

self.onmessage = ({ data }: MessageEvent<SearchRequest>) => self.postMessage(findPassages(data));
