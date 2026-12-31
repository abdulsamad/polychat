import { createHostedFiles, type HostedFile } from '@/utils/hosted-files';
import { getDeviceStorage } from '@/utils/storage-keys';
import source from './files.json';

/*
 * The speech models people can download, one for each group of languages. They come straight from
 * their maker's pages, at a fixed version, and are checked against the hashes in files.json. The
 * engine that runs them comes with the app.
 */
export interface VoicePack {
  /** By the app's own codes: what the model calls each language. */
  languages: Partial<Record<string, string>>;
  file: HostedFile;
}

export type PackProblem = 'cannot-run' | 'no-room' | 'unreachable';

export interface PacksState {
  /** The files of the packs on this device, by name. */
  kept: ReadonlySet<string>;
  download?: { pack: VoicePack; loaded: number; total: number };
  problem?: { pack: VoicePack; kind: PackProblem };
}

const { engine, speechDetector, languageDetector } = source;
/** Every pack needs these, so they come with the first one. */
const sharedModels: readonly HostedFile[] = [speechDetector, languageDetector];
export const voicePacks: readonly VoicePack[] = source.packs;

const engineUrl = new URL('./tinyasr.wasm', import.meta.url).href;
const files = createHostedFiles({
  cacheName: 'polychat-voice-input',
  getUrl: ({ name }) =>
    name === engine.name
      ? engineUrl
      : `https://huggingface.co/TelegramMessenger/TinyASR/resolve/${source.huggingFaceRevision}/models/${name}`,
  getMirrorUrl: ({ name }) =>
    name === engine.name
      ? engineUrl
      : `https://raw.githubusercontent.com/dkaraush/tinyasr/${source.gitHubRevision}/models/${name}`,
  files: [engine, ...sharedModels, ...voicePacks.map(({ file }) => file)],
});

let state: PacksState = { kept: new Set() };
const listeners = new Set<() => void>();
const update = (change: Partial<PacksState>) => {
  state = { ...state, ...change };
  listeners.forEach((listener) => listener());
};
export const getPacksState = () => state;
export const onPacksChange = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The pack for a language, and what its model calls it. `language` is a BCP 47 tag. */
export const findVoicePack = (language: string) => {
  const locale = new Intl.Locale(language).maximize();
  for (const pack of voicePacks) {
    const code =
      pack.languages[locale.language] ?? pack.languages[`${locale.language}-${locale.script}`];
    if (code) return { pack, code };
  }
  return undefined;
};

/** For where site storage is blocked. */
let chosenHere: string[] = [];
const readChosen = (): string[] => {
  try {
    const names: unknown = JSON.parse(getDeviceStorage().getItem('voice-packs-chosen') ?? '[]');
    return Array.isArray(names) ? names : [];
  } catch {
    return chosenHere;
  }
};
const writeChosen = (names: readonly string[]) => {
  chosenHere = [...new Set(names)];
  try {
    getDeviceStorage().setItem('voice-packs-chosen', JSON.stringify(chosenHere));
  } catch {
    // It holds until the page is left.
  }
};
/**
 * Whether a person wants this pack used, also when its files are gone: their voice then must not go
 * to the browser's recognition, which may send it away, until they say so.
 */
export const isPackChosen = ({ file }: VoicePack) => readChosen().includes(file.name);
export const forgetChosenPacks = () => writeChosen([]);

export const isPackKept = ({ file }: VoicePack) => state.kept.has(file.name);

export type Voice = NonNullable<ReturnType<typeof findVoicePack>>;
/** Every language there is a pack for on this device. */
export const getKeptVoices = (): Voice[] =>
  voicePacks
    .filter(isPackKept)
    .flatMap((pack) => Object.values(pack.languages).map((code) => ({ pack, code: code! })));

/** What a person has to download for a pack. The first one brings the parts that all share. */
export const getDownloadSize = ({ file }: VoicePack) =>
  [file, ...(state.kept.size ? [] : [engine, ...sharedModels])].reduce(
    (sum, { size }) => sum + size,
    0
  );

export const canRunVoicePacks = () =>
  typeof AudioWorkletNode === 'function' &&
  typeof DecompressionStream === 'function' &&
  typeof WebAssembly === 'object' &&
  typeof caches === 'object' &&
  Boolean(navigator.mediaDevices);

/** Looks at what is on this device. Chats that need the room may have pushed a pack out. */
export const checkPacks = async () => {
  if (!canRunVoicePacks()) return;
  const names = await files.getKeptNames([...sharedModels, ...voicePacks.map(({ file }) => file)]);
  const hasShared = sharedModels.every(({ name }) => names.delete(name));
  const kept = hasShared ? names : new Set<string>();
  if (kept.size) writeChosen([...readChosen(), ...kept]);
  update({ kept });
};

/** Never downloads a pack. The engine is the app's own, so an update of it is fetched when needed. */
export const readPack = async (pack: VoicePack) => {
  const kept = await files.get([pack.file, ...sharedModels], { onlyKept: true }).catch((error) => {
    update({ kept: new Set([...state.kept].filter((name) => name !== pack.file.name)) });
    throw error;
  });
  const { [engine.name]: engineFile } = await files.get([engine]);
  return {
    engine: engineFile,
    model: kept[pack.file.name],
    speechDetector: kept[speechDetector.name],
    languageDetector: kept[languageDetector.name],
  };
};

let downloading: AbortController | undefined;

/** Ends with the signal, whatever the step waits for. */
const orStop = <T>(step: Promise<T>, signal: AbortSignal) =>
  new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    step.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });

/**
 * One at a time. `tryOut` loads the pack once, so that "ready" is known to be true. Tells whether
 * the pack is there now.
 */
export const downloadPack = async (
  pack: VoicePack,
  tryOut: (pack: VoicePack, signal: AbortSignal) => Promise<unknown>
) => {
  if (downloading) return false;
  const wasChosen = isPackChosen(pack);
  const controller = new AbortController();
  downloading = controller;
  const { signal } = controller;
  update({ problem: undefined, download: { pack, loaded: 0, total: getDownloadSize(pack) } });
  let kind: PackProblem = 'unreachable';
  try {
    await files.get([engine, ...sharedModels, pack.file], {
      signals: [signal],
      onProgress: (loaded, total) => {
        if (!signal.aborted) update({ download: { pack, loaded, total } });
      },
    });
    kind = 'no-room';
    await orStop(checkPacks(), signal);
    if (!isPackKept(pack)) throw new Error('It could not be kept in this browser');
    kind = 'cannot-run';
    await orStop(tryOut(pack, signal), signal);
    update({ download: undefined });
    return true;
  } catch (error) {
    if (!signal.aborted) console.error('The voice pack could not be added:', error);
    update({ download: undefined, problem: signal.aborted ? undefined : { pack, kind } });
    await deletePack(pack);
    if (!wasChosen) unchoose(pack);
    return false;
  } finally {
    downloading = undefined;
  }
};

export const stopPackDownload = () => downloading?.abort();

const unchoose = ({ file }: VoicePack) => {
  writeChosen(readChosen().filter((name) => name !== file.name));
  update({});
};

/** The last pack takes the parts that all of them share with it. */
const deletePack = async (pack: VoicePack) => {
  const kept = new Set([...state.kept].filter((name) => name !== pack.file.name));
  const isLast = !kept.size && !state.download;
  update({ kept });
  await files.remove(pack.file).catch(() => undefined);
  if (isLast) await Promise.all([engine, ...sharedModels].map(files.remove)).catch(() => undefined);
  await checkPacks();
};

/** Also turns it off, so that the browser's own recognition is used again. */
export const removePack = async (pack: VoicePack) => {
  unchoose(pack);
  await deletePack(pack);
};
