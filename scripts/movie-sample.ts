/**
 * Generates the media of the Halcyon Guard sample universe: a reference image for every look,
 * place and prop, and an approved draft take for each keyed scene of "First Spark". Prompts and
 * references come from the same code the app uses, so the sample shows exactly what Movie Maker
 * sends. Output goes to apps/client/public/movie-samples/halcyon-guard with a manifest.json.
 *
 *   scripts/movie-sample.sh --dry-run               Plan and price only. No key, no spend.
 *   OPENROUTER_API_KEY=... scripts/movie-sample.sh  Generates what is missing, after confirming.
 *
 * Options:
 *   --image-model ID       OpenRouter image model (default bytedance-seed/seedream-5-0-lite)
 *   --video-model ID       OpenRouter video model (default google/veo-3.1-fast)
 *   --max-references N     Reference images per video request (default: the model's documented
 *                          limit, 3 for Veo 3.1, otherwise the app's cap of 4)
 *   --redo KEY             Regenerate one item; a take also redoes the later takes of its story
 *   --yes                  Skip the spend confirmation
 *
 * Finished items are kept in the manifest, so a failed run resumes without paying twice. The key
 * is read from the environment, sent only to openrouter.ai and never printed.
 */
import { execFile } from 'node:child_process';
import {
  readdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
  copyFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs, promisify } from 'node:util';

import type { VideoModelCapabilities } from '../packages/utils/src/models';
import { OPENROUTER_APP_HEADERS } from '../packages/utils/src/openrouter';
import { analyzeAudioSamples, evaluateTechnicalChecks } from '../packages/utils/src/movie/checks';
import { estimateImageCost, type MovieImagePrice } from '../packages/utils/src/movie/cost';
import { planSceneRender } from '../packages/utils/src/movie/render';
import {
  createHalcyonGuardSample,
  movieSampleMediaSchema,
  type MovieSampleImage,
  type MovieSampleMedia,
} from '../packages/utils/src/movie/sample';
import type { MovieTakeReference } from '../packages/utils/src/movie/types';
import { fetchVideoApi, parseVideoJob } from '../packages/utils/src/video';

const run = promisify(execFile);
const OPENROUTER = 'https://openrouter.ai/api/v1';
const OUT_DIR = path.resolve('apps/client/public/movie-samples/halcyon-guard');
const MANIFEST = path.join(OUT_DIR, 'manifest.json');

const { values: args } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    yes: { type: 'boolean', default: false },
    'image-model': { type: 'string', default: 'bytedance-seed/seedream-5-0-lite' },
    'video-model': { type: 'string', default: 'google/veo-3.1-fast' },
    'max-references': { type: 'string' },
    redo: { type: 'string', multiple: true, default: [] },
  },
});
const imageModel = args['image-model'];
const videoModel = args['video-model'];
const maxReferences =
  args['max-references'] === undefined ? undefined : Number(args['max-references']);

const usd = (value: number) => `$${value.toFixed(2)}`;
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
      return { version: 1, images: {}, takes: {} };
    throw error;
  }
};

const saveManifest = async (media: MovieSampleMedia) => {
  const sorted = {
    version: media.version,
    images: Object.fromEntries(Object.entries(media.images).sort(([a], [b]) => a.localeCompare(b))),
    takes: Object.fromEntries(Object.entries(media.takes).sort(([a], [b]) => a.localeCompare(b))),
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
 * overwrites the previous.
 */
const writeJpeg = async (source: string, file: string, maxEdge: number, last = false) => {
  const target = path.join(OUT_DIR, file);
  await ffmpeg(
    ...(last ? ['-sseof', '-1'] : []),
    '-i',
    source,
    ...(last ? ['-update', '1'] : ['-frames:v', '1']),
    '-vf',
    `scale='min(${maxEdge},iw)':'min(${maxEdge},ih)':force_original_aspect_ratio=decrease`,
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

const loadImagePrices = async () => {
  const [vendor, ...rest] = imageModel.split('/');
  const body = (await (
    await openrouter(`/images/models/${vendor}/${rest.join('/')}/endpoints`, null)
  ).json()) as { endpoints?: Array<{ pricing?: unknown }> };
  return (body.endpoints ?? []).map((endpoint) =>
    (Array.isArray(endpoint.pricing) ? endpoint.pricing : []).filter(
      (line): line is MovieImagePrice =>
        typeof line?.billable === 'string' &&
        typeof line?.unit === 'string' &&
        typeof line?.cost_usd === 'number'
    )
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

/** Everything needed to render one keyed scene, from the sample as it stands now. */
const planTake = (media: MovieSampleMedia, key: string, capabilities: VideoModelCapabilities) => {
  const sample = build(media);
  const slot = sample.takeSlots.find((entry) => entry.key === key)!;
  const { bundle } = sample;
  const story = bundle.stories.find(({ id }) => id === slot.storyId)!;
  const scenes = story.sceneIds.map((id) => bundle.scenes.find((scene) => scene.id === id)!);
  const scene = scenes.find(({ id }) => id === slot.sceneId)!;
  const plan = planSceneRender(
    {
      universe: {
        ...bundle.universe,
        defaults: { ...bundle.universe.defaults, draftModel: videoModel },
      },
      story,
      scene,
      scenes,
      world: bundle.world,
      takes: bundle.takes,
    },
    { tier: 'draft', capabilities, hasApiKey: true }
  );
  const fileOf = (assetId: string) => {
    const blobKey = bundle.world.assets.find(({ id }) => id === assetId)?.blobKey;
    return sample.files.find((file) => file.blobKey === blobKey)?.file;
  };
  const toSample = (reference: MovieTakeReference) => {
    const key = sample.keyOf.get(reference.assetId);
    const character = reference.characterId ? sample.keyOf.get(reference.characterId) : undefined;
    if (!key || (reference.characterId && !character))
      fail(`Scene "${scene.title}" uses a reference the sample cannot name.`);
    return { key: key!, role: reference.role, ...(character ? { character } : {}) };
  };
  return { plan, scene, fileOf, toSample };
};

const generateImage = async (
  apiKey: string,
  slot: ReturnType<typeof build>['imageSlots'][number],
  media: MovieSampleMedia,
  scratch: string
): Promise<{ image: MovieSampleImage; cost?: number }> => {
  const references = await Promise.all(
    slot.referenceKeys.map(async (key) => {
      const reference = media.images[key] ?? fail(`Generate "${key}" before "${slot.key}".`);
      return { type: 'image_url', image_url: { url: await dataUrl(reference.file, scratch) } };
    })
  );
  const response = await openrouter('/images', apiKey, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: imageModel,
      prompt: slot.prompt,
      n: 1,
      response_format: 'b64_json',
      aspect_ratio: slot.aspectRatio,
      ...(references.length ? { input_references: references } : {}),
    }),
  });
  const body = (await response.json()) as {
    data?: Array<{ b64_json?: string }>;
    usage?: { cost?: number };
  };
  const b64 = body.data?.[0]?.b64_json ?? fail(`No image came back for "${slot.key}".`);
  const raw = path.join(scratch, `${slot.key}.raw`);
  await writeFile(raw, Buffer.from(b64, 'base64'));
  const image = await writeJpeg(raw, `${slot.key}.jpg`, 1280);
  return {
    image: { ...image, generation: { model: imageModel, prompt: slot.prompt } },
    ...(typeof body.usage?.cost === 'number' ? { cost: body.usage.cost } : {}),
  };
};

const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Renders, downloads and measures one take, then adds it to the manifest. */
const renderTake = async (
  apiKey: string,
  key: string,
  media: MovieSampleMedia,
  capabilities: VideoModelCapabilities,
  scratch: string
) => {
  const { plan, scene, fileOf, toSample } = planTake(media, key, capabilities);
  const blocking = plan.issues.filter(({ level }) => level !== 'warning');
  if (blocking.length)
    fail(`"${scene.title}" is not ready: ${blocking.map(({ message }) => message).join(' ')}`);
  const seed = Math.floor(Math.random() * 2 ** 31);
  const attach = async (reference: MovieTakeReference) =>
    dataUrl(
      fileOf(reference.assetId) ?? fail(`A reference of "${scene.title}" has no file.`),
      scratch
    );
  const inputs = plan.references.filter(({ role }) => role !== 'first-frame');
  const frames = plan.references.filter(({ role }) => role === 'first-frame');

  console.log(`  Rendering "${scene.title}" with ${inputs.length} reference images...`);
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

  // H.264 and AAC keep the clips playable everywhere and joinable without re-encoding.
  const base = key.replace(/\//g, '--');
  const file = `${base}.mp4`;
  const target = path.join(OUT_DIR, file);
  const encoded = path.join(scratch, 'take-encoded.mp4');
  await ffmpeg(
    '-i',
    raw,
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
  const lastFrame = await writeJpeg(target, `${base}-last.jpg`, 1280, true);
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
    settings: {
      durationSec: plan.settings.durationSec,
      resolution: plan.settings.resolution,
      aspectRatio: plan.settings.aspectRatio,
      generateAudio: plan.settings.generateAudio,
      seed,
    },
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
  return typeof job.usage?.cost === 'number' ? job.usage.cost : undefined;
};

const main = async () => {
  if (maxReferences !== undefined && !(Number.isInteger(maxReferences) && maxReferences > 0)) {
    fail('--max-references must be a whole number above 0.');
  }
  const media = await loadManifest();
  const slots = build(media);

  for (const key of args.redo ?? []) {
    delete media.images[key];
    const index = slots.takeSlots.findIndex((slot) => slot.key === key);
    if (index >= 0) {
      const { storyId } = slots.takeSlots[index];
      for (const slot of slots.takeSlots.slice(index))
        if (slot.storyId === storyId) delete media.takes[slot.key];
    }
  }

  // Handmade images are committed next to the manifest and only measured here.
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

  const [imagePrices, capabilities] = await Promise.all([
    loadImagePrices(),
    loadVideoCapabilities(),
  ]);
  const images = slots.imageSlots.filter(({ key, handmade }) => !handmade && !media.images[key]);
  const takes = slots.takeSlots.filter(({ key }) => !media.takes[key]);
  let total = 0;
  console.log(`Image model: ${imageModel}\nVideo model: ${videoModel}\n`);
  for (const slot of images) {
    const estimate = estimateImageCost(imagePrices, { referenceCount: slot.referenceKeys.length });
    if (estimate.usd === undefined) fail(`${imageModel}: ${estimate.reason}`);
    total += estimate.usd!;
    console.log(`  image  ${slot.key.padEnd(34)} up to ${usd(estimate.usd!)}`);
  }
  for (const slot of takes) {
    const { plan } = planTake(media, slot.key, capabilities);
    if (plan.estimate.usd === undefined) fail(`${videoModel}: ${plan.estimate.reason}`);
    total += plan.estimate.usd!;
    console.log(`  take   ${slot.key.padEnd(34)} up to ${usd(plan.estimate.usd!)}`);
  }
  console.log(
    images.length + takes.length
      ? `\n${images.length} images and ${takes.length} takes, up to ${usd(total)} in total.`
      : '\nEverything is generated already.'
  );
  // A dry run only plans: it never writes, so previewing a --redo cannot drop the current take.
  if (args['dry-run']) return;
  if (!(images.length + takes.length)) {
    await saveManifest(media);
    return;
  }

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
  try {
    for (const slot of images) {
      console.log(`Generating image ${slot.key}...`);
      const { image, cost } = await generateImage(apiKey, slot, media, scratch);
      media.images[slot.key] = image;
      spent += cost ?? 0;
      await saveManifest(media);
    }
    for (const slot of takes) {
      console.log(`Generating take ${slot.key}...`);
      spent += (await renderTake(apiKey, slot.key, media, capabilities, scratch)) ?? 0;
      await saveManifest(media);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
    console.log(`\nOpenRouter reported ${usd(spent)} spent in this run.`);
  }
};

main().catch((error: unknown) => {
  console.error(`\n${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
