/**
 * Generates the media of the Halcyon Guard sample universe: a reference image for every look,
 * place and prop, a keyframe for each keyed scene of "First Spark", and an approved draft take
 * that starts on it. Prompts and references come from the same code the app uses, so the sample
 * shows exactly what Movie Maker sends. Output goes to apps/client/public/movie-samples/
 * halcyon-guard with a manifest.json.
 *
 *   scripts/movie-sample.sh --dry-run                Plan and price only. No key, no spend.
 *   OPENROUTER_API_KEY=... scripts/movie-sample.sh   Generates what is missing, after confirming.
 *   ... --keyframes                                  Images and keyframes only, no videos.
 *   scripts/movie-sample.sh --flow DIR               A folder per shot to make by hand in Google
 *                                                    Flow: first the keyframe prompt and its
 *                                                    reference images, then the keyframe and the
 *                                                    video prompt. Free.
 *   scripts/movie-sample.sh --import DIR             Adds the keyframes and clips saved in those
 *                                                    folders to the sample. Free.
 *
 * Options:
 *   --max-usd N            Spend cap for one run (default 2). A run over it does not start.
 *   --only KEY             Limit the run to these items (repeatable)
 *   --image-model ID       Image model of the keyframes (default bytedance-seed/seedream-5-0-lite).
 *                          Imported keyframes are recorded with it (default
 *                          google/gemini-3-pro-image, Nano Banana Pro in Flow).
 *   --video-model ID       Video model of the takes (default google/veo-3.1-fast). Imported clips
 *                          are recorded with it (default google/gemini-omni-1.2-flash, the model
 *                          they are rendered with in Flow).
 *   --max-references N     Reference images per video request (default: the model's documented
 *                          limit, 3 for Veo 3.1, otherwise the app's cap of 4)
 *   --redo KEY             Regenerate one item. For a scene key it redoes the take and the takes
 *                          chained after it; with --keyframes it redoes the keyframe and its take.
 *                          With --flow the shot is set up again and its old files move to an
 *                          old-<time> folder.
 *   --yes                  Skip the spend confirmation
 *
 * Finished items are kept in the manifest, so a failed run resumes without paying twice. The key
 * is read from the environment, sent only to openrouter.ai and never printed.
 */
import { execFile } from 'node:child_process';
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs, promisify } from 'node:util';

import type { VideoModelCapabilities } from '../packages/utils/src/models';
import { OPENROUTER_APP_HEADERS } from '../packages/utils/src/openrouter';
import { analyzeAudioSamples, evaluateTechnicalChecks } from '../packages/utils/src/movie/checks';
import {
  estimateImageCost,
  parseImageEndpoints,
  type MovieImageEndpoints,
} from '../packages/utils/src/movie/cost';
import { planSceneRender, type MovieRenderSettings } from '../packages/utils/src/movie/render';
import {
  createHalcyonGuardSample,
  movieSampleMediaSchema,
  type MovieSampleImage,
  type MovieSampleMedia,
} from '../packages/utils/src/movie/sample';
import type { MovieTakeReference, MovieTakeTier } from '../packages/utils/src/movie/types';
import { fetchVideoApi, parseVideoJob } from '../packages/utils/src/video';

const run = promisify(execFile);
const OPENROUTER = 'https://openrouter.ai/api/v1';
const OUT_DIR = path.resolve('apps/client/public/movie-samples/halcyon-guard');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');

const { values: args } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
    keyframes: { type: 'boolean', default: false },
    flow: { type: 'string' },
    import: { type: 'string' },
    'max-usd': { type: 'string', default: '2' },
    only: { type: 'string', multiple: true, default: [] },
    'image-model': { type: 'string' },
    'video-model': { type: 'string' },
    'max-references': { type: 'string' },
    redo: { type: 'string', multiple: true, default: [] },
  },
});
// The Flow models First Spark is made with by hand, free on the user's plan, as their OpenRouter
// ids so imported keyframes and clips are recorded like rendered ones.
const FLOW_IMAGE_MODEL = { name: 'Nano Banana Pro', id: 'google/gemini-3-pro-image' };
const FLOW_MODEL = { name: 'Omni 1.2 Flash', id: 'google/gemini-omni-1.2-flash' };
const fromFlow = args.flow !== undefined || args.import !== undefined;
const imageModel =
  args['image-model'] ?? (fromFlow ? FLOW_IMAGE_MODEL.id : 'bytedance-seed/seedream-5-0-lite');
const videoModel = args['video-model'] ?? (fromFlow ? FLOW_MODEL.id : 'google/veo-3.1-fast');
const maxReferences =
  args['max-references'] === undefined ? undefined : Number(args['max-references']);
const maxUsd = Number(args['max-usd']);
const only = new Set(args.only);
const picked = (key: string) => !only.size || only.has(key);
/** A folder given on the command line, from where the command was run. */
const fromCaller = (dir: string) =>
  path.resolve(process.env.MOVIE_SAMPLE_CALLER_DIR ?? process.cwd(), dir);

const usd = (value: number) => `$${value.toFixed(2)}`;
const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const fail = (message: string): never => {
  throw new Error(message);
};

/** The same ids on every build, so slots and keys line up between steps. */
const build = (media: MovieSampleMedia) => {
  let counter = 0;
  return createHalcyonGuardSample({ newId: () => `id-${++counter}`, now: 0 }, media);
};

const loadManifest = async (): Promise<MovieSampleMedia> => {
  try {
    return movieSampleMediaSchema.parse(JSON.parse(await readFile(MANIFEST, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return { version: 1, images: {}, keyframes: {}, takes: {} };
    throw error;
  }
};

const saveManifest = async (media: MovieSampleMedia) => {
  const sortedByKey = <T>(record: Record<string, T>) =>
    Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
  const sorted = {
    version: media.version,
    images: sortedByKey(media.images),
    keyframes: sortedByKey(media.keyframes),
    takes: sortedByKey(media.takes),
  };
  await writeFile(`${MANIFEST}.tmp`, `${JSON.stringify(sorted, null, 2)}\n`);
  await rename(`${MANIFEST}.tmp`, MANIFEST);
};

const ffmpeg = (...argv: string[]) => run('ffmpeg', ['-y', '-loglevel', 'error', ...argv]);

const probe = async (file: string) => {
  const { stdout } = await run('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_type,width,height:format=duration',
    '-of',
    'json',
    file,
  ]);
  const info = JSON.parse(stdout) as {
    streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
    format?: { duration?: string };
  };
  const video = info.streams?.find(({ codec_type }) => codec_type === 'video');
  return {
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    durationSec: Number(info.format?.duration ?? 0),
    hasAudio: Boolean(info.streams?.some(({ codec_type }) => codec_type === 'audio')),
  };
};

/**
 * A JPEG in the sample folder, no larger than `maxEdge` on its long side. From a video it is the
 * first frame, or with `last` the very last one: the final second is decoded and each frame
 * overwrites the previous. With `aspect` ("16:9") the middle of the image is cropped to it.
 */
const writeJpeg = async (
  source: string,
  file: string,
  maxEdge: number,
  { last = false, aspect }: { last?: boolean; aspect?: string } = {}
) => {
  const target = path.join(OUT_DIR, file);
  const [across, down] = aspect?.split(':') ?? [];
  await ffmpeg(
    ...(last ? ['-sseof', '-1'] : []),
    '-i',
    source,
    ...(last ? ['-update', '1'] : ['-frames:v', '1']),
    '-vf',
    [
      ...(aspect ? [`crop='min(iw,ih*${across}/${down})':'min(ih,iw*${down}/${across})'`] : []),
      `scale='min(${maxEdge},iw)':'min(${maxEdge},ih)':force_original_aspect_ratio=decrease`,
    ].join(','),
    '-q:v',
    '3',
    target
  );
  const { width, height } = await probe(target);
  return { file, mediaType: 'image/jpeg', bytes: (await stat(target)).size, width, height };
};

/** A sample file as a request attachment: a JPEG data URL of at most 1024 px, like the app sends. */
const dataUrl = async (file: string, scratch: string) => {
  const target = path.join(scratch, `ref-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
  await ffmpeg(
    '-i',
    path.join(OUT_DIR, file),
    '-vf',
    "scale='min(1024,iw)':'min(1024,ih)':force_original_aspect_ratio=decrease",
    '-q:v',
    '4',
    target
  );
  return `data:image/jpeg;base64,${(await readFile(target)).toString('base64')}`;
};

const openrouter = async (pathname: string, apiKey: string | null, init: RequestInit = {}) => {
  const response = await fetch(`${OPENROUTER}${pathname}`, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(180000),
    headers: {
      ...OPENROUTER_APP_HEADERS,
      ...Object.fromEntries(new Headers(init.headers)),
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 300);
    fail(`OpenRouter ${pathname} returned ${response.status}. ${detail}`);
  }
  return response;
};

const loadImageEndpoints = async (): Promise<MovieImageEndpoints> => {
  const [vendor, ...rest] = imageModel.split('/');
  return parseImageEndpoints(
    await (await openrouter(`/images/models/${vendor}/${rest.join('/')}/endpoints`, null)).json()
  );
};

const loadVideoCapabilities = async (): Promise<VideoModelCapabilities> => {
  const body = (await (await openrouter('/videos/models', null)).json()) as {
    data?: Array<Record<string, unknown>>;
  };
  const entry = body.data?.find(({ id }) => id === videoModel);
  if (!entry) fail(`OpenRouter has no video model "${videoModel}".`);
  const numbers = (value: unknown) =>
    Array.isArray(value) && value.every((item) => typeof item === 'number') ? value : undefined;
  const strings = (value: unknown) =>
    Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : undefined;
  return {
    durations: numbers(entry!.supported_durations),
    resolutions: strings(entry!.supported_resolutions),
    aspectRatios: strings(entry!.supported_aspect_ratios),
    ...(typeof entry!.generate_audio === 'boolean' ? { generateAudio: entry!.generate_audio } : {}),
    pricingSkus: Object.fromEntries(
      Object.entries((entry!.pricing_skus ?? {}) as Record<string, unknown>).filter(
        (sku): sku is [string, string] => typeof sku[1] === 'string'
      )
    ),
    frameImages: strings(entry!.supported_frame_images),
    ...(maxReferences ? { maxReferences } : {}),
  };
};

/** Everything needed to render one keyed scene at a tier, from the sample as it stands now. */
const planScene = (
  media: MovieSampleMedia,
  key: string,
  tier: MovieTakeTier,
  {
    capabilities,
    imageEndpoints,
  }: { capabilities?: VideoModelCapabilities; imageEndpoints?: MovieImageEndpoints } = {}
) => {
  const sample = build(media);
  const slot =
    sample.takeSlots.find((entry) => entry.key === key) ??
    fail(`The sample has no scene "${key}".`);
  const { bundle } = sample;
  const story = bundle.stories.find(({ id }) => id === slot.storyId)!;
  const scenes = story.sceneIds.map((id) => bundle.scenes.find((scene) => scene.id === id)!);
  const scene = scenes.find(({ id }) => id === slot.sceneId)!;
  const plan = planSceneRender(
    {
      universe: {
        ...bundle.universe,
        defaults: { ...bundle.universe.defaults, draftModel: videoModel, imageModel },
      },
      story,
      scene,
      scenes,
      world: bundle.world,
      takes: bundle.takes,
    },
    {
      tier,
      capabilities,
      imagePricing: imageEndpoints?.prices,
      imageReferenceLimit: imageEndpoints?.maxReferences,
      hasApiKey: true,
    }
  );
  const fileOf = (assetId: string) => {
    const blobKey = bundle.world.assets.find(({ id }) => id === assetId)?.blobKey;
    return (
      sample.files.find((file) => file.blobKey === blobKey)?.file ??
      fail(`A reference of "${scene.title}" has no file.`)
    );
  };
  const toSample = (reference: MovieTakeReference) => {
    const key = sample.keyOf.get(reference.assetId);
    const character = reference.characterId ? sample.keyOf.get(reference.characterId) : undefined;
    if (!key || (reference.characterId && !character))
      fail(`Scene "${scene.title}" uses a reference the sample cannot name.`);
    return { key: key!, role: reference.role, ...(character ? { character } : {}) };
  };
  // Shots are numbered by their place in the story, like the app's scene list.
  const shot = `${String(story.sceneIds.indexOf(scene.id) + 1).padStart(2, '0')}-${key.split('/').pop()}`;
  return { plan, scene, fileOf, toSample, shot };
};
type ScenePlan = ReturnType<typeof planScene>;

const assertReady = ({ plan, scene }: ScenePlan, { free = false } = {}) => {
  // Flow renders on the user's plan, so its shots skip the price and budget checks.
  const blocking = plan.issues.filter(
    ({ level, code }) =>
      level !== 'warning' && !(free && (code === 'no-price' || code === 'over-budget'))
  );
  if (blocking.length)
    fail(`"${scene.title}" is not ready: ${blocking.map(({ message }) => message).join(' ')}`);
};

/** What a take records about its settings, with the seed when one was sent. */
const recordedSettings = (
  { durationSec, resolution, aspectRatio, generateAudio }: MovieRenderSettings,
  seed?: number
) => ({
  durationSec,
  resolution,
  aspectRatio,
  generateAudio,
  ...(seed !== undefined ? { seed } : {}),
});

/** One image from OpenRouter's image API, requested the way the app does, saved as a JPEG. */
const requestImage = async (
  apiKey: string,
  {
    prompt,
    aspectRatio,
    referenceFiles,
    seed,
  }: { prompt: string; aspectRatio: string; referenceFiles: string[]; seed?: number },
  file: string,
  scratch: string
): Promise<{ image: MovieSampleImage; cost?: number }> => {
  const references = await Promise.all(
    referenceFiles.map(async (reference) => ({
      type: 'image_url',
      image_url: { url: await dataUrl(reference, scratch) },
    }))
  );
  const response = await openrouter('/images', apiKey, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: imageModel,
      prompt,
      n: 1,
      response_format: 'b64_json',
      aspect_ratio: aspectRatio,
      ...(seed !== undefined ? { seed } : {}),
      ...(references.length ? { input_references: references } : {}),
    }),
  });
  const body = (await response.json()) as {
    data?: Array<{ b64_json?: string }>;
    usage?: { cost?: number };
  };
  const b64 = body.data?.[0]?.b64_json ?? fail(`No image came back for ${file}.`);
  const raw = path.join(scratch, `${file}.raw`);
  await writeFile(raw, Buffer.from(b64, 'base64'));
  return {
    image: await writeJpeg(raw, file, 1280),
    ...(typeof body.usage?.cost === 'number' ? { cost: body.usage.cost } : {}),
  };
};

/** A reference image of a look, place or prop. Returns the reported cost. */
const generateImage = async (
  apiKey: string,
  slot: ReturnType<typeof build>['imageSlots'][number],
  media: MovieSampleMedia,
  scratch: string
) => {
  const referenceFiles = slot.referenceKeys.map(
    (key) => (media.images[key] ?? fail(`Generate "${key}" before "${slot.key}".`)).file
  );
  const { image, cost } = await requestImage(
    apiKey,
    { prompt: slot.prompt, aspectRatio: slot.aspectRatio, referenceFiles },
    `${slot.key}.jpg`,
    scratch
  );
  media.images[slot.key] = { ...image, generation: { model: imageModel, prompt: slot.prompt } };
  return cost;
};

const keyframeFile = (key: string) => `${key.replace(/\//g, '--')}-keyframe.jpg`;

/**
 * A scene's keyframe: the app's preview of the scene, with the same prompt and references. The
 * scene's video then starts on it. Returns the reported cost.
 */
const generateKeyframe = async (
  apiKey: string,
  key: string,
  media: MovieSampleMedia,
  imageEndpoints: MovieImageEndpoints,
  scratch: string
) => {
  const planned = planScene(media, key, 'preview', { imageEndpoints });
  assertReady(planned);
  const { plan, fileOf, toSample } = planned;
  const seed = Math.floor(Math.random() * 2 ** 31);
  const { image, cost } = await requestImage(
    apiKey,
    {
      prompt: plan.prompt,
      aspectRatio: plan.settings.aspectRatio,
      referenceFiles: plan.references.map(({ assetId }) => fileOf(assetId)),
      seed,
    },
    keyframeFile(key),
    scratch
  );
  media.keyframes[key] = {
    ...image,
    model: imageModel,
    prompt: plan.prompt,
    settings: recordedSettings(plan.settings, seed),
    references: plan.references.map(toSample),
    droppedReferences: plan.dropped.map(toSample),
  };
  return cost;
};

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * Encodes a finished clip into the sample folder, measures it, and records it as the scene's
 * take with what its render was sent.
 */
const storeClip = async (
  media: MovieSampleMedia,
  key: string,
  source: string,
  { plan, toSample }: ScenePlan,
  scratch: string,
  seed?: number
) => {
  // H.264 and AAC keep the clips playable everywhere and joinable without re-encoding.
  const base = key.replace(/\//g, '--');
  const file = `${base}.mp4`;
  const target = path.join(OUT_DIR, file);
  const encoded = path.join(scratch, 'take-encoded.mp4');
  await ffmpeg(
    '-i',
    source,
    '-c:v',
    'libx264',
    '-crf',
    '22',
    '-preset',
    'slow',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    encoded
  );
  await copyFile(encoded, target);
  const facts = await probe(target);
  const firstFrame = await writeJpeg(target, `${base}-first.jpg`, 1280);
  const lastFrame = await writeJpeg(target, `${base}-last.jpg`, 1280, { last: true });
  const sheetFile = `${base}-sheet.jpg`;
  await ffmpeg(
    '-i',
    target,
    '-vf',
    `fps=10/${Math.max(0.1, facts.durationSec)},scale=192:-2,tile=5x2`,
    '-frames:v',
    '1',
    '-q:v',
    '4',
    path.join(OUT_DIR, sheetFile)
  );
  let audio;
  if (facts.hasAudio) {
    const { stdout } = await run(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-i',
        target,
        '-vn',
        '-f',
        'f32le',
        '-ac',
        '2',
        '-ar',
        '48000',
        'pipe:1',
      ],
      { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 }
    );
    const samples = new Float32Array(
      stdout.buffer,
      stdout.byteOffset,
      Math.floor(stdout.byteLength / 4)
    );
    const left = new Float32Array(samples.length / 2);
    const right = new Float32Array(samples.length / 2);
    for (let index = 0; index < left.length; index++) {
      left[index] = samples[index * 2];
      right[index] = samples[index * 2 + 1];
    }
    audio = analyzeAudioSamples([left, right], 48000);
  }

  media.takes[key] = {
    file,
    mediaType: 'video/mp4',
    bytes: (await stat(target)).size,
    model: videoModel,
    prompt: plan.prompt,
    settings: recordedSettings(plan.settings, seed),
    references: plan.references.map(toSample),
    droppedReferences: plan.dropped.map(toSample),
    firstFrame,
    lastFrame,
    contactSheet: {
      file: sheetFile,
      mediaType: 'image/jpeg',
      bytes: (await stat(path.join(OUT_DIR, sheetFile))).size,
    },
    checks: {
      technical: evaluateTechnicalChecks(plan.settings, facts),
      ...(audio ? { audio } : {}),
    },
  };
};

/** Renders a take on OpenRouter, then stores it. Returns the reported cost. */
const renderTake = async (
  apiKey: string,
  key: string,
  media: MovieSampleMedia,
  capabilities: VideoModelCapabilities,
  scratch: string
) => {
  const planned = planScene(media, key, 'draft', { capabilities });
  assertReady(planned);
  const { plan, scene, fileOf } = planned;
  const seed = Math.floor(Math.random() * 2 ** 31);
  const attach = async (reference: MovieTakeReference) =>
    dataUrl(fileOf(reference.assetId), scratch);
  const inputs = plan.references.filter(({ role }) => role !== 'first-frame');
  const frames = plan.references.filter(({ role }) => role === 'first-frame');

  console.log(
    frames.length
      ? `  Rendering "${scene.title}" from its keyframe...`
      : `  Rendering "${scene.title}" with ${inputs.length} reference images...`
  );
  const response = await fetchVideoApi('/api/v1/videos', apiKey, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: videoModel,
      prompt: plan.prompt,
      ...(inputs.length
        ? {
            input_references: await Promise.all(
              inputs.map(async (reference) => ({
                type: 'image_url',
                image_url: { url: await attach(reference) },
              }))
            ),
          }
        : {}),
      ...(frames.length
        ? {
            frame_images: await Promise.all(
              frames.map(async (reference) => ({
                type: 'image_url',
                image_url: { url: await attach(reference) },
                frame_type: 'first_frame',
              }))
            ),
          }
        : {}),
      duration: plan.settings.durationSec,
      resolution: plan.settings.resolution,
      aspect_ratio: plan.settings.aspectRatio,
      generate_audio: plan.settings.generateAudio,
      seed,
    }),
  });
  let job = parseVideoJob(await response.json());
  const deadline = Date.now() + 15 * 60 * 1000;
  let interval = 3000;
  while (job.status !== 'completed') {
    if (['failed', 'cancelled', 'expired'].includes(job.status))
      fail(
        `"${scene.title}" ${job.status}: ${typeof job.error === 'string' ? job.error : (job.error?.message ?? '')}`
      );
    if (Date.now() > deadline) fail(`"${scene.title}" is still rendering after 15 minutes.`);
    await wait(interval);
    interval = Math.min(30000, interval * 1.5);
    job = parseVideoJob(
      await (
        await fetchVideoApi(
          job.polling_url || `/api/v1/videos/${encodeURIComponent(job.id)}`,
          apiKey
        )
      ).json()
    );
  }
  const video = await fetchVideoApi(
    `/api/v1/videos/${encodeURIComponent(job.id)}/content?index=0`,
    apiKey
  );
  const raw = path.join(scratch, 'take-raw.mp4');
  await writeFile(raw, Buffer.from(await video.arrayBuffer()));
  await storeClip(media, key, raw, planned, scratch, seed);
  return typeof job.usage?.cost === 'number' ? job.usage.cost : undefined;
};

/** The draft plan of a scene that starts on its keyframe, as Flow renders it. */
const planFlowShot = (media: MovieSampleMedia, key: string) => {
  const planned = planScene(media, key, 'draft');
  const [reference, ...rest] = planned.plan.references;
  if (reference?.role !== 'first-frame' || rest.length)
    fail(`"${planned.scene.title}" does not start on its keyframe.`);
  return planned;
};

const IMAGE_FILE = /\.(png|jpe?g|webp)$/i;
const VIDEO_FILE = /\.(mp4|mov)$/i;
/** What the script writes into a shot folder. Every other file there was saved from Flow. */
const isWritten = (name: string) =>
  name === 'keyframe.jpg' || name.startsWith('ref-') || name.endsWith('.txt');

/** The newest file saved from Flow into a shot folder, of the kind `pattern` matches. */
const newestSaved = async (folder: string, pattern: RegExp) => {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const files = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && pattern.test(entry.name) && !isWritten(entry.name))
      .map(async ({ name }) => ({ name, modified: (await stat(path.join(folder, name))).mtimeMs }))
  );
  const newest = files.sort((a, b) => b.modified - a.modified)[0];
  return newest && path.join(folder, newest.name);
};

/** Moves a shot folder's files, or only its videos, into an old-<time> folder. */
const archiveShot = async (folder: string, videosOnly: boolean) => {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const names = entries
    .filter((entry) => entry.isFile() && (!videosOnly || VIDEO_FILE.test(entry.name)))
    .map(({ name }) => name);
  if (!names.length) return;
  const old = path.join(folder, `old-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  await mkdir(old);
  for (const name of names) await rename(path.join(folder, name), path.join(old, name));
  console.log(`  ${path.basename(folder)}: old files moved to ${path.basename(old)}`);
};

const flowReadme = (dir: string) => `First Spark - shots to make by hand in Google Flow

One folder per shot, numbered by its place in the story. A missing number is an
insert the app builds itself, like the phone news alert. Keep the Flow agent
off, and use the same models for every shot so they match.

Step 1, the keyframe (folders with keyframe-prompt.txt). Images use 0 credits.
1. In the settings chip at the bottom right of the prompt box: Image, 16:9,
   ${FLOW_IMAGE_MODEL.name}. x2 or more gives you a choice.
2. Add every ref-*.jpg of the folder as an ingredient with the + button.
3. Paste everything in keyframe-prompt.txt as the prompt and generate.
4. Download the best image into the same folder.

Step 2, the video (folders with prompt.txt). Each clip uses 24 credits.
1. Settings: Video, Frames, 16:9, ${FLOW_MODEL.name}, 720p, 8 sec, x1.
2. Upload keyframe.jpg with Add media, then click Start in the prompt box and
   pick it. Leave End empty.
3. Paste everything in prompt.txt as the prompt and generate.
4. In the clip's menu, choose Download > 720p Original size and move the MP4
   into the same folder.

After each step, from the repo:
  scripts/movie-sample.sh --import "${dir}"
It adds the newest image or video saved in each folder, and writes step 2 for
the keyframes it adds. Keyframes are recorded as ${FLOW_IMAGE_MODEL.id} and
clips as ${FLOW_MODEL.id}; made with other models, add --image-model or
--video-model with their ids.

To make a shot again:
  scripts/movie-sample.sh --flow "${dir}" --only KEY --redo KEY
This drops its clip; add --keyframes to start again from a new keyframe. The
shot's old files move into an old-<time> folder.
`;

/**
 * Sets up one shot for Flow. Without a keyframe: the keyframe prompt and its reference images.
 * With one: the keyframe and the video prompt that starts on it.
 */
const writeFlowShot = async (media: MovieSampleMedia, dir: string, key: string) => {
  const keyframe = media.keyframes[key];
  const planned = keyframe ? planFlowShot(media, key) : planScene(media, key, 'preview');
  assertReady(planned, { free: true });
  const { plan, fileOf, shot } = planned;
  if (args['dry-run']) return shot;
  const folder = path.join(dir, shot);
  await mkdir(folder, { recursive: true });
  if (keyframe) {
    await copyFile(path.join(OUT_DIR, keyframe.file), path.join(folder, 'keyframe.jpg'));
    await writeFile(path.join(folder, 'prompt.txt'), `${plan.prompt}\n`);
  } else {
    await writeFile(path.join(folder, 'keyframe-prompt.txt'), `${plan.prompt}\n`);
    for (const [index, { assetId }] of plan.references.entries()) {
      const file = fileOf(assetId);
      await copyFile(path.join(OUT_DIR, file), path.join(folder, `ref-${index + 1}-${file}`));
    }
  }
  return shot;
};

/** A folder per shot to make in Flow, each at the step it has reached. */
const writeFlowFolder = async (media: MovieSampleMedia, dir: string) => {
  const shots = build(media).takeSlots.filter(({ key }) => picked(key));
  if (args.redo.length && !args['dry-run']) {
    // A redone shot starts clean, so nothing it replaces can be imported again.
    for (const key of args.redo.filter((key) => shots.some((slot) => slot.key === key)))
      await archiveShot(path.join(dir, planScene(media, key, 'draft').shot), !args.keyframes);
    await saveManifest(media);
  }
  const steps = { keyframe: 0, video: 0 };
  for (const { key } of shots) {
    if (media.takes[key]) {
      console.log(`  ${planScene(media, key, 'draft').shot.padEnd(24)} done`);
      continue;
    }
    const step = media.keyframes[key] ? 'video' : 'keyframe';
    steps[step]++;
    console.log(`  ${(await writeFlowShot(media, dir, key)).padEnd(24)} ${step} step`);
  }
  if (args['dry-run']) return;
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'README.txt'), flowReadme(dir));
  console.log(
    `\n${counted(steps.keyframe, 'keyframe')} and ${counted(steps.video, 'video')} to make in ${dir}. Start with README.txt.`
  );
};

/** A keyframe saved from Flow, recorded with the prompt and references of the scene's preview. */
const storeKeyframe = async (media: MovieSampleMedia, key: string, source: string) => {
  const planned = planScene(media, key, 'preview');
  assertReady(planned, { free: true });
  const { plan, scene, toSample } = planned;
  // Flow's 16:9 images are a little wider (1376x768), so the middle is cropped to the scene's
  // shape; an image of another shape is the wrong one.
  const { aspectRatio } = plan.settings;
  const { width, height } = await probe(source);
  const [across, down] = aspectRatio.split(':').map(Number);
  if (!width || !height || Math.abs(width / height / (across / down) - 1) > 0.02)
    fail(`${path.basename(source)} is ${width}x${height}, but "${scene.title}" is ${aspectRatio}.`);
  media.keyframes[key] = {
    ...(await writeJpeg(source, keyframeFile(key), 1280, { aspect: aspectRatio })),
    model: imageModel,
    prompt: plan.prompt,
    settings: recordedSettings(plan.settings),
    references: plan.references.map(toSample),
    droppedReferences: plan.dropped.map(toSample),
  };
};

/**
 * Adds what was saved from Flow: the newest image in a shot folder as the scene's keyframe, or,
 * once it has one, the newest video as its take. Shots that get a keyframe get their video step.
 */
const importFromFlow = async (media: MovieSampleMedia, dir: string) => {
  const keyframes: Array<{ key: string; source: string }> = [];
  const clips: Array<{ key: string; source: string }> = [];
  for (const { key } of build(media).takeSlots) {
    if (!picked(key) || media.takes[key]) continue;
    const { shot } = planScene(media, key, 'draft');
    const keyed = Boolean(media.keyframes[key]);
    const source = await newestSaved(path.join(dir, shot), keyed ? VIDEO_FILE : IMAGE_FILE);
    if (!source) continue;
    console.log(`  ${shot.padEnd(24)} ${keyed ? 'clip    ' : 'keyframe'} ${path.basename(source)}`);
    (keyed ? clips : keyframes).push({ key, source });
  }
  if (!keyframes.length && !clips.length) return console.log('Nothing new to import.');
  if (args['dry-run']) return;
  for (const { key, source } of keyframes) {
    await storeKeyframe(media, key, source);
    await saveManifest(media);
    await writeFlowShot(media, dir, key);
  }
  const scratch = await mkdtemp(path.join(tmpdir(), 'polychat-sample-'));
  try {
    for (const { key, source } of clips) {
      await storeClip(media, key, source, planFlowShot(media, key), scratch);
      await saveManifest(media);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  console.log(
    `\nImported ${counted(keyframes.length, 'keyframe')} as ${imageModel} and ${counted(clips.length, 'clip')} as ${videoModel}.`
  );
  if (keyframes.length) console.log('Their folders now hold step 2: keyframe.jpg and prompt.txt.');
};

/**
 * Drops the items named by --redo so they are made again. A scene's take goes with the takes
 * chained after it, which start on its last frame; with --keyframes its keyframe goes too.
 */
const forgetRedone = (media: MovieSampleMedia) => {
  const { bundle, takeSlots } = build(media);
  const keyOfScene = new Map(takeSlots.map(({ sceneId, key }) => [sceneId, key]));
  for (const key of args.redo ?? []) {
    delete media.images[key];
    const slot = takeSlots.find((entry) => entry.key === key);
    if (!slot) continue;
    if (args.keyframes) delete media.keyframes[key];
    delete media.takes[key];
    const { sceneIds } = bundle.stories.find(({ id }) => id === slot.storyId)!;
    for (const id of sceneIds.slice(sceneIds.indexOf(slot.sceneId) + 1)) {
      if (!bundle.scenes.find((scene) => scene.id === id)?.chainFromPrevious) break;
      const next = keyOfScene.get(id);
      if (next) delete media.takes[next];
    }
  }
};

const main = async () => {
  if (maxReferences !== undefined && !(Number.isInteger(maxReferences) && maxReferences > 0)) {
    fail('--max-references must be a whole number above 0.');
  }
  if (!(Number.isFinite(maxUsd) && maxUsd >= 0)) fail('--max-usd must be a number of dollars.');
  if (args.flow && args.import) fail('Use --flow or --import, not both.');
  if (args.import && args.redo.length)
    fail('Use --redo with --flow, which sets the shot up again before you import it.');
  const media = await loadManifest();
  forgetRedone(media);

  if (args.flow) return writeFlowFolder(media, fromCaller(args.flow));
  if (args.import) return importFromFlow(media, fromCaller(args.import));

  // Handmade images are committed next to the manifest and only measured here.
  const slots = build(media);
  const present = new Set(await readdir(OUT_DIR));
  for (const slot of slots.imageSlots.filter(({ handmade }) => handmade)) {
    if (media.images[slot.key]) continue;
    const file = [`${slot.key}.jpg`, `${slot.key}.png`].find((name) => present.has(name));
    if (!file) fail(`Add the handmade image ${slot.key}.jpg to ${OUT_DIR}.`);
    const { width, height } = await probe(path.join(OUT_DIR, file!));
    media.images[slot.key] = {
      file: file!,
      mediaType: file!.endsWith('.png') ? 'image/png' : 'image/jpeg',
      bytes: (await stat(path.join(OUT_DIR, file!))).size,
      width,
      height,
    };
  }

  const [imageEndpoints, capabilities] = await Promise.all([
    loadImageEndpoints(),
    loadVideoCapabilities(),
  ]);
  const priced = (estimate: { usd?: number; reason?: string }, model: string) =>
    estimate.usd ?? fail(`${model}: ${estimate.reason}`);
  const images = slots.imageSlots
    .filter(({ key, handmade }) => !handmade && !media.images[key] && picked(key))
    .map((slot) => ({
      slot,
      usd: priced(
        estimateImageCost(imageEndpoints.prices, { referenceCount: slot.referenceKeys.length }),
        imageModel
      ),
    }));
  const keyframes = slots.takeSlots
    .filter(({ key }) => !media.keyframes[key] && picked(key))
    .map(({ key }) => ({
      key,
      usd: priced(planScene(media, key, 'preview', { imageEndpoints }).plan.estimate, imageModel),
    }));
  const takes = args.keyframes
    ? []
    : slots.takeSlots
        .filter(({ key }) => !media.takes[key] && picked(key))
        .map(({ key }) => ({
          key,
          usd: priced(planScene(media, key, 'draft', { capabilities }).plan.estimate, videoModel),
        }));

  console.log(`Image model: ${imageModel}\nVideo model: ${videoModel}\n`);
  for (const { slot, usd: cost } of images)
    console.log(`  image     ${slot.key.padEnd(34)} up to ${usd(cost)}`);
  for (const { key, usd: cost } of keyframes)
    console.log(`  keyframe  ${key.padEnd(34)} up to ${usd(cost)}`);
  for (const { key, usd: cost } of takes)
    console.log(`  take      ${key.padEnd(34)} up to ${usd(cost)}`);
  const total = [...images, ...keyframes, ...takes].reduce((sum, item) => sum + item.usd, 0);
  const count = images.length + keyframes.length + takes.length;
  console.log(
    count
      ? `\n${counted(images.length, 'image')}, ${counted(keyframes.length, 'keyframe')} and ${counted(takes.length, 'take')}, up to ${usd(total)} in total.`
      : '\nEverything is generated already.'
  );
  const overCap = `Up to ${usd(total)} is over the ${usd(maxUsd)} cap. Raise it with --max-usd, or pick items with --only.`;
  // A dry run only plans: it never writes, so previewing a --redo cannot drop the current take.
  if (args['dry-run']) {
    if (total > maxUsd) console.log(overCap);
    return;
  }
  if (!count) {
    await saveManifest(media);
    return;
  }
  if (total > maxUsd) fail(overCap);

  const apiKey =
    process.env.OPENROUTER_API_KEY?.trim() || fail('Set OPENROUTER_API_KEY to generate.');
  if (!args.yes) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await prompt.question(`Spend up to ${usd(total)} on OpenRouter? [y/N] `);
    prompt.close();
    if (!/^y(es)?$/i.test(answer.trim())) return console.log('Nothing was spent.');
  }

  const scratch = await mkdtemp(path.join(tmpdir(), 'polychat-sample-'));
  let spent = 0;
  // Reported costs count when they come back, estimates otherwise, so the cap holds even when
  // a provider charges more than its published price.
  let committed = 0;
  const step = async (
    label: string,
    estimate: number,
    generate: () => Promise<number | undefined>
  ) => {
    if (committed + estimate > maxUsd + 1e-9)
      fail(`Stopped before ${label}: it could take this run past the ${usd(maxUsd)} cap.`);
    console.log(`Generating ${label}...`);
    const cost = await generate();
    spent += cost ?? 0;
    committed += cost ?? estimate;
    await saveManifest(media);
  };
  try {
    for (const { slot, usd: estimate } of images)
      await step(`image ${slot.key}`, estimate, () => generateImage(apiKey, slot, media, scratch));
    for (const { key, usd: estimate } of keyframes)
      await step(`keyframe ${key}`, estimate, () =>
        generateKeyframe(apiKey, key, media, imageEndpoints, scratch)
      );
    for (const { key, usd: estimate } of takes)
      await step(`take ${key}`, estimate, () =>
        renderTake(apiKey, key, media, capabilities, scratch)
      );
  } finally {
    await rm(scratch, { recursive: true, force: true });
    console.log(`\nOpenRouter reported ${usd(spent)} spent in this run.`);
  }
};

main().catch((error: unknown) => {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
