import { z } from 'zod';

import { createMovieStory, createMovieUniverse } from './defaults';
import { characterReferencePrompt, locationReferencePrompt, propReferencePrompt } from './prompt';
import type {
  MovieArc,
  MovieAsset,
  MovieCanonFact,
  MovieCastMember,
  MovieCharacter,
  MovieDialogueLine,
  MovieIdFactory,
  MovieLocation,
  MovieLook,
  MovieReferenceRole,
  MovieScene,
  MovieStory,
  MovieTake,
  MovieTakeReference,
  MovieUniverse,
  MovieUniverseBundle,
} from './types';

interface SampleIds {
  newId: MovieIdFactory;
  now: number;
}

/** A plain file name inside the sample's media folder; never a path. */
const fileName = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,99}$/);
const mediaFile = z.object({
  file: fileName,
  mediaType: z.string().regex(/^(image|video)\/[a-z0-9.+-]+$/),
  bytes: z.number().int().nonnegative(),
});
const imageFile = mediaFile.extend({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  generation: z.object({ model: z.string(), prompt: z.string() }).optional(),
});
const roles = [
  'character',
  'location',
  'scene-asset',
  'previous-frame',
  'first-frame',
] as const satisfies readonly MovieReferenceRole[];
const sampleReference = z.object({
  key: z.string(),
  role: z.enum(roles),
  character: z.string().optional(),
});
const takeSettings = z.object({
  durationSec: z.number().positive(),
  resolution: z.string(),
  aspectRatio: z.string(),
  generateAudio: z.boolean(),
  seed: z.number().int().optional(),
});
/** What a render was sent, so the sample's takes show it like the app's own. */
const renderRecord = {
  model: z.string(),
  prompt: z.string(),
  settings: takeSettings,
  references: z.array(sampleReference),
  droppedReferences: z.array(sampleReference),
};
/** A scene's keyframe: a preview still the scene's videos start on. */
const keyframeMedia = imageFile.extend(renderRecord);
const takeMedia = mediaFile.extend({
  ...renderRecord,
  firstFrame: imageFile,
  lastFrame: imageFile,
  contactSheet: mediaFile,
  checks: z.object({
    technical: z
      .object({
        durationSec: z.number(),
        width: z.number(),
        height: z.number(),
        hasAudio: z.boolean(),
        durationMatches: z.boolean(),
        resolutionMatches: z.boolean().nullable(),
        aspectRatioMatches: z.boolean().nullable(),
      })
      .optional(),
    audio: z
      .object({
        peakDb: z.number(),
        rmsDb: z.number(),
        silentGaps: z.array(z.object({ startSec: z.number(), endSec: z.number() })),
      })
      .optional(),
  }),
});

/**
 * The media manifest of a sample, written by scripts/movie-sample.sh next to the files it lists.
 * Images and takes are keyed by the sample's own media keys, never by record ids.
 */
export const movieSampleMediaSchema = z.object({
  version: z.literal(1),
  images: z.record(z.string(), imageFile),
  /** Keyed by scene, like takes. Manifests from before keyframes have none. */
  keyframes: z.record(z.string(), keyframeMedia).default({}),
  takes: z.record(z.string(), takeMedia),
});
export type MovieSampleMedia = z.infer<typeof movieSampleMediaSchema>;
export type MovieSampleTakeMedia = MovieSampleMedia['takes'][string];
export type MovieSampleKeyframe = MovieSampleMedia['keyframes'][string];
export type MovieSampleImage = MovieSampleMedia['images'][string];

/** An image a sample can carry, with the prompt the media script generates it from. */
export interface MovieSampleImageSlot {
  key: string;
  name: string;
  prompt: string;
  aspectRatio: string;
  /** Images sent with the prompt, so a second look keeps the same face. */
  referenceKeys: string[];
  /** Drawn by hand and committed with the sample instead of generated. */
  handmade?: boolean;
}

/** A scene the media script renders, in story order. */
export interface MovieSampleTakeSlot {
  key: string;
  storyId: string;
  sceneId: string;
}

export interface MovieSampleBuild {
  bundle: MovieUniverseBundle;
  /** Media to store before the bundle, fetched from the sample's media folder. */
  files: Array<{ blobKey: string; file: string; mediaType: string; bytes: number }>;
  imageSlots: MovieSampleImageSlot[];
  takeSlots: MovieSampleTakeSlot[];
  /** The media key of every keyed character and asset, by record id. */
  keyOf: ReadonlyMap<string, string>;
}

type SceneDraft = Partial<Omit<MovieScene, 'id' | 'storyId'>> & {
  title: string;
  /** Media key of the scene's sample take; only keyed scenes are rendered for the sample. */
  key?: string;
};
type StoryDraft = Partial<Omit<MovieStory, 'id' | 'universeId' | 'sceneIds'>> & { title: string };

/**
 * Builders for sample records. Every record gets the sample's universe id, and ids are drawn in
 * call order, so a sample built twice with the same id factory and media is identical. Records
 * given a media key pick up their file from `media` when it has one.
 */
const sampleKit = (
  universe: MovieUniverse,
  { newId, now }: SampleIds,
  media?: MovieSampleMedia
) => {
  const universeId = universe.id;
  const stories: MovieStory[] = [];
  const scenes: MovieScene[] = [];
  const takes: MovieTake[] = [];
  const mediaAssets: MovieAsset[] = [];
  const files: MovieSampleBuild['files'] = [];
  const imageSlots: MovieSampleImageSlot[] = [];
  const takeSlots: MovieSampleTakeSlot[] = [];
  const idOf = new Map<string, string>();
  const keyOf = new Map<string, string>();
  const lookKeys = new Map<MovieLook, string>();
  const register = (key: string, id: string) => {
    idOf.set(key, id);
    keyOf.set(id, key);
  };
  const storeFile = ({ file, mediaType, bytes }: z.infer<typeof mediaFile>) => {
    const blobKey = newId();
    files.push({ blobKey, file, mediaType, bytes });
    return blobKey;
  };
  const imageFields = (image: MovieSampleImage) => ({
    blobKey: storeFile(image),
    mediaType: image.mediaType,
    size: image.bytes,
    width: image.width,
    height: image.height,
    ...(image.generation ? { origin: 'generated' as const, generation: image.generation } : {}),
  });
  /** A new image asset for a keyed look, location or take frame. */
  const imageAsset = (
    key: string,
    image: MovieSampleImage,
    fields: Pick<MovieAsset, 'name' | 'origin' | 'tags'>
  ): MovieAsset => {
    const id = newId();
    const asset: MovieAsset = {
      id,
      universeId,
      lineageId: id,
      version: 1,
      kind: 'image',
      description: '',
      createdAt: now,
      ...fields,
      ...imageFields(image),
    };
    mediaAssets.push(asset);
    register(key, id);
    return asset;
  };

  const resolveReference = (
    reference: MovieSampleTakeMedia['references'][number]
  ): MovieTakeReference | undefined => {
    const assetId = idOf.get(reference.key);
    const characterId = reference.character ? idOf.get(reference.character) : undefined;
    if (!assetId || (reference.character && !characterId)) return undefined;
    return { assetId, version: 1, role: reference.role, ...(characterId ? { characterId } : {}) };
  };

  /** A render's references as the take records them, or undefined when one cannot be found. */
  const resolveReferences = ({
    references,
    droppedReferences,
  }: Pick<MovieSampleTakeMedia, 'references' | 'droppedReferences'>) => {
    const sent = references.map(resolveReference);
    const dropped = droppedReferences.map(resolveReference);
    // A take must record exactly what was sent, so an unresolved reference drops the take.
    if ([...sent, ...dropped].some((reference) => !reference)) return undefined;
    return { sent: sent as MovieTakeReference[], dropped: dropped as MovieTakeReference[] };
  };

  /**
   * The keyframe of a keyed scene as a ready preview take, chosen as the scene's start frame the
   * way "Use as start frame" does it: a frame asset that shares the preview's image.
   */
  const sampleKeyframe = (scene: MovieScene, key: string) => {
    const keyframe = media?.keyframes[key];
    const references = keyframe && resolveReferences(keyframe);
    if (!keyframe || !references) return undefined;
    const blobKey = storeFile(keyframe);
    const frameId = newId();
    mediaAssets.push({
      id: frameId,
      universeId,
      lineageId: frameId,
      version: 1,
      kind: 'image',
      origin: 'frame',
      name: `Start frame of ${scene.title}`,
      description: '',
      tags: ['frame', 'start'],
      blobKey,
      mediaType: keyframe.mediaType,
      size: keyframe.bytes,
      width: keyframe.width,
      height: keyframe.height,
      createdAt: now,
    });
    register(`${key}#start`, frameId);
    const take: MovieTake = {
      id: newId(),
      sceneId: scene.id,
      tier: 'preview',
      model: keyframe.model,
      settings: keyframe.settings,
      assembledPrompt: keyframe.prompt,
      references: references.sent,
      droppedReferences: references.dropped,
      status: 'ready',
      mediaBlobKey: blobKey,
      aiDecisions: [],
      createdAt: now,
      completedAt: now,
    };
    return { take, startFrameAssetId: frameId };
  };

  /** The approved draft take of a keyed scene, or undefined when its media does not fit. */
  const sampleTake = (scene: MovieScene, key: string): MovieTake | undefined => {
    const take = media?.takes[key];
    const references = take && resolveReferences(take);
    if (!take || !references) return undefined;
    const frame = (position: 'first' | 'last', image: MovieSampleImage) =>
      imageAsset(`${key}#${position}`, image, {
        name: `${position === 'first' ? 'First' : 'Last'} frame of a draft take`,
        origin: 'frame',
        tags: ['frame', position],
      });
    const firstFrame = frame('first', take.firstFrame);
    const lastFrame = frame('last', take.lastFrame);
    return {
      id: newId(),
      sceneId: scene.id,
      tier: 'draft',
      model: take.model,
      settings: take.settings,
      assembledPrompt: take.prompt,
      references: references.sent,
      droppedReferences: references.dropped,
      status: 'ready',
      mediaBlobKey: storeFile(take),
      firstFrameAssetId: firstFrame.id,
      lastFrameAssetId: lastFrame.id,
      contactSheetBlobKey: storeFile(take.contactSheet),
      checks: take.checks,
      aiDecisions: [],
      createdAt: now,
      completedAt: now,
    };
  };

  return {
    look: (name: string, description: string, key?: string): MovieLook => {
      const look = { id: newId(), name, description, referenceAssetIds: [] };
      if (key) lookKeys.set(look, key);
      return look;
    },
    character: ({
      key,
      looks,
      ...fields
    }: Pick<MovieCharacter, 'name' | 'bible' | 'looks'> &
      Partial<Pick<MovieCharacter, 'aliases' | 'voice' | 'traits' | 'relationships'>> & {
        key?: string;
      }): MovieCharacter => {
      const id = newId();
      if (key) register(key, id);
      let firstLookKey: string | undefined;
      return {
        id,
        universeId,
        aliases: [],
        voice: '',
        traits: '',
        relationships: '',
        ...fields,
        looks: looks.map((look) => {
          const lookKey = lookKeys.get(look);
          if (!lookKey) return look;
          const name = `${fields.name} - ${look.name}`;
          imageSlots.push({
            key: lookKey,
            name,
            prompt:
              characterReferencePrompt(universe, fields, look) +
              (firstLookKey
                ? ' Keep the face, hair and build exactly as in the reference image.'
                : ''),
            aspectRatio: '2:3',
            referenceKeys: firstLookKey ? [firstLookKey] : [],
          });
          firstLookKey ??= lookKey;
          const image = media?.images[lookKey];
          if (!image) return look;
          const asset = imageAsset(lookKey, image, { name, origin: 'upload', tags: ['character'] });
          return { ...look, referenceAssetIds: [asset.id] };
        }),
      };
    },
    location: (name: string, description: string, key?: string): MovieLocation => {
      const location: MovieLocation = {
        id: newId(),
        universeId,
        name,
        description,
        referenceAssetIds: [],
      };
      if (!key) return location;
      imageSlots.push({
        key,
        name,
        prompt: locationReferencePrompt(universe, location),
        aspectRatio: '16:9',
        referenceKeys: [],
      });
      const image = media?.images[key];
      if (!image) return location;
      const asset = imageAsset(key, image, { name, origin: 'upload', tags: ['location'] });
      return { ...location, referenceAssetIds: [asset.id] };
    },
    /** A prop or brand item; it carries its file itself when the media has one. */
    asset: (
      name: string,
      description: string,
      tags: string[],
      key?: string,
      { aspectRatio = '1:1', handmade = false } = {}
    ): MovieAsset => {
      const id = newId();
      const asset: MovieAsset = {
        id,
        universeId,
        lineageId: id,
        version: 1,
        kind: 'image',
        origin: 'upload',
        name,
        description,
        tags,
        createdAt: now,
      };
      if (!key) return asset;
      register(key, id);
      imageSlots.push({
        key,
        name,
        prompt: propReferencePrompt(universe, asset),
        aspectRatio,
        referenceKeys: [],
        ...(handmade ? { handmade } : {}),
      });
      const image = media?.images[key];
      return image ? { ...asset, ...imageFields(image) } : asset;
    },
    canon: (text: string): MovieCanonFact => ({
      id: newId(),
      universeId,
      text,
      status: 'active',
      createdAt: now,
    }),
    arc: (title: string, description: string, beats: string[]): MovieArc => ({
      id: newId(),
      universeId,
      title,
      description,
      beats: beats.map((text) => ({ id: newId(), text, done: false })),
      status: 'open',
    }),
    cast: (character: MovieCharacter, look: MovieLook): MovieCastMember => ({
      characterId: character.id,
      lookId: look.id,
    }),
    line: (character: MovieCharacter, line: string, delivery = ''): MovieDialogueLine => ({
      id: newId(),
      speaker: { type: 'character', characterId: character.id },
      line,
      delivery,
    }),
    /**
     * Adds a story with its scenes in order. A keyed scene starts on its keyframe when the media
     * has one, and gets its sample take approved.
     */
    story: (fields: StoryDraft, drafts: SceneDraft[], storyKey?: string) => {
      const storyId = newId();
      const storyScenes = drafts.map(({ key, ...draft }): MovieScene => {
        const scene: MovieScene = {
          type: 'generated',
          action: '',
          camera: '',
          dialogue: [],
          audioNotes: '',
          durationSec: 8,
          cast: [],
          assetIds: [],
          chainFromPrevious: false,
          aiDecisions: [],
          ...draft,
          id: newId(),
          storyId,
        };
        if (!key || !storyKey || scene.type !== 'generated') return scene;
        const sceneKey = `${storyKey}/${key}`;
        takeSlots.push({ key: sceneKey, storyId, sceneId: scene.id });
        const keyframe = sampleKeyframe(scene, sceneKey);
        const framed = keyframe
          ? { ...scene, startFrameAssetId: keyframe.startFrameAssetId }
          : scene;
        if (keyframe) takes.push(keyframe.take);
        const take = sampleTake(framed, sceneKey);
        if (!take) return framed;
        takes.push(take);
        return {
          ...framed,
          approvedTakeId: take.id,
          ...(take.settings.seed !== undefined ? { seed: take.settings.seed } : {}),
        };
      });
      scenes.push(...storyScenes);
      stories.push(
        createMovieStory({
          ...fields,
          id: storyId,
          universeId,
          now,
          sceneIds: storyScenes.map(({ id }) => id),
        })
      );
    },
    /** Finishes a sample: the world's described assets come first, then the media-born ones. */
    build: (
      world: Omit<MovieUniverseBundle['world'], 'assets'> & { assets: MovieAsset[] }
    ): MovieSampleBuild => ({
      bundle: {
        universe,
        world: { ...world, assets: [...world.assets, ...mediaAssets] },
        stories,
        scenes,
        takes,
      },
      files,
      imageSlots,
      takeSlots,
      keyOf,
    }),
  };
};

/**
 * English, widescreen. An original superhero team with two fully scripted stories, so every scene
 * can be rendered once reference images are added. No real or licensed characters.
 */
export const createHalcyonGuardSample = (
  ids: SampleIds,
  media?: MovieSampleMedia
): MovieSampleBuild => {
  const universe = createMovieUniverse({
    id: ids.newId(),
    now: ids.now,
    name: 'Halcyon Guard',
    description:
      'Sample superhero universe: a young team protecting Port Meridian from a villain who redraws the city.',
    styleBlock:
      'Premium stylized 3D animated superhero feature film, iconic heroic character designs, bold comic-book colors, cinematic lighting.',
    language: 'en-US',
    defaults: {
      draftModel: null,
      finalModel: null,
      imageModel: null,
      aspectRatio: '16:9',
      resolution: '720p',
      generateAudio: true,
    },
  });
  const kit = sampleKit(universe, ids, media);

  const riyaStreet = kit.look(
    'Street',
    'Faded olive bomber jacket over a white t-shirt, black cargo joggers, scuffed white high-top sneakers, black wireless earbuds, courier bag across the chest.',
    'riya-street'
  );
  const riyaSuit = kit.look(
    'Suit',
    'Fitted navy armored suit with cyan seams, a glowing cyan wave emblem on the chest, fingerless navy gloves, no mask, hair tied back.',
    'riya-suit'
  );
  const riya = kit.character({
    key: 'riya',
    name: 'Riya Sen',
    aliases: ['Tidewire'],
    bible:
      'Indian woman, 19, slim athletic build, warm brown skin, sharp dark eyes, shoulder-length black hair with one electric-blue streak on the left side, small silver hoop in the right ear.',
    voice: 'Quick, bright, slightly sarcastic young female voice.',
    // Powers stay out of the bible, which every prompt and reference image gets, so they only
    // show in the scenes whose action uses them.
    traits:
      'Brave, impulsive, jokes when scared. Power: glowing cyan lightning that traces along her forearms and hands when she uses it.',
    relationships: 'Mentored by Marcus Vale. Best friends with Juno Park.',
    looks: [riyaStreet, riyaSuit],
  });

  const marcusArmor = kit.look(
    'Field armor',
    'Matte charcoal tactical armor with amber shoulder plates, thick bronze bracer on the left forearm, heavy black boots.',
    'marcus-armor'
  );
  const marcusCivilian = kit.look(
    'Civilian',
    'Dark green henley, worn denim jacket, grey trousers, brown work boots, the bronze bracer still on the left forearm.',
    'marcus-civilian'
  );
  const marcus = kit.character({
    key: 'marcus',
    name: 'Marcus Vale',
    aliases: ['Bulwark'],
    bible:
      'Black man, mid-40s, 6 ft 4, broad shoulders, close-cropped grey-flecked hair and short beard, calm brown eyes, faded burn scar on the right side of the neck.',
    voice: 'Low, steady, warm baritone.',
    traits:
      'Patient, protective, a former firefighter. Power: a translucent amber hexagonal hard-light shield projected from the bronze bracer on his left forearm.',
    relationships: 'Leader of the Halcyon Guard. Mentor to Riya Sen.',
    looks: [marcusArmor, marcusCivilian],
  });

  const junoWorkshop = kit.look(
    'Workshop',
    'Oversized yellow hoodie with rolled sleeves, utility apron full of tools, purple sneakers, magnifying goggles pushed up on the forehead.',
    'juno-workshop'
  );
  const juno = kit.character({
    key: 'juno',
    name: 'Juno Park',
    aliases: ['Glint'],
    bible:
      'Korean-American teen, 16, small and wiry, round glasses, messy black bob haircut, ink smudges on the fingers. Always followed by three palm-sized silver drones with blue lights.',
    voice: 'Fast, nerdy, excited teen voice.',
    traits: 'Genius engineer, talks too fast, hates being underestimated.',
    relationships: "Best friends with Riya Sen. Builds the Guard's gear.",
    looks: [junoWorkshop],
  });

  const silasCoat = kit.look(
    'Map coat',
    'Long midnight-blue coat with brass buttons and a map-print lining, high collar, black leather gloves, a long brass quill in the right hand.',
    'silas-coat'
  );
  const silas = kit.character({
    key: 'silas',
    name: 'Silas Grey',
    aliases: ['The Cartographer'],
    bible:
      'Pale man, 50s, very tall and thin, gaunt face, slicked-back silver hair, a thin scar across the right cheek, pale grey eyes. Draws glowing violet lines in the air with his brass quill, and what he draws becomes real.',
    voice: 'Soft, precise, amused older male voice with a slight rasp.',
    traits: 'Calm and theatrical. Believes the city is a rough draft he can improve.',
    relationships: 'Enemy of the Halcyon Guard.',
    looks: [silasCoat],
  });

  const bridge = kit.location(
    'Harbor bridge',
    'A long steel suspension bridge over Port Meridian harbor at dusk, six lanes of traffic, orange sky, container ships below.',
    'harbor-bridge'
  );
  const rooftop = kit.location(
    'Halcyon Tower rooftop',
    'Night rooftop of a glass tower with a helipad and a round holographic briefing table glowing amber, the lit Port Meridian skyline behind.',
    'tower-rooftop'
  );
  const lab = kit.location(
    "Juno's garage lab",
    'A cluttered converted garage with drones hanging from the ceiling, three curved monitors, workbenches, neon strip lights and a holographic projector.',
    'garage-lab'
  );
  const fold = kit.location(
    'The Fold',
    'A pocket dimension of torn city streets that curve up into a violet sky, buildings hanging upside down, glowing violet map lines on every surface.',
    'the-fold'
  );

  const emblem = kit.asset(
    'Halcyon Guard emblem',
    'A cyan and amber shield emblem: a wave inside a hexagon.',
    ['logo'],
    'emblem'
  );
  const newsAlert = kit.asset(
    'Bridge news alert',
    'Phone screenshot of a breaking news alert: "Mystery hero catches falling steel on Harbor Bridge".',
    ['insert'],
    'news-alert',
    { aspectRatio: '9:19.5', handmade: true }
  );
  const map = kit.asset(
    "The Cartographer's map",
    'A large hand-drawn map of Port Meridian on old yellowed paper, covered in glowing violet ink lines.',
    ['prop'],
    'map'
  );

  const joinsArc = kit.arc('Riya joins the Guard', 'From hiding her powers to choosing the team.', [
    'Riya saves the bridge on her own',
    'Marcus offers her a place on the team',
    'Riya fights beside the Guard in her own suit',
    'Riya takes the name Tidewire',
  ]);
  const mapArc = kit.arc("The Cartographer's map", 'Every fold in the city comes from his map.', [
    'The first fold opens over the harbor bridge',
    'The Guard burns the map inside the fold',
    'Silas starts a second map',
    'The Guard brings the night bus home',
  ]);

  // Every shot names its framing, keeps to one camera move and asks for sound effects only:
  // models drop what a prompt leaves open, and Veo withheld takes that asked for music.
  kit.story(
    {
      title: 'First Spark',
      logline:
        'A fold rips open over the harbor bridge, and a bike courier with a secret must choose between staying hidden and joining the Halcyon Guard before the Cartographer folds the whole city.',
      kind: 'standalone',
      cast: [
        kit.cast(riya, riyaStreet),
        kit.cast(marcus, marcusArmor),
        kit.cast(juno, junoWorkshop),
        kit.cast(silas, silasCoat),
      ],
      locationIds: [bridge.id, lab.id, rooftop.id, fold.id],
      assetIds: [newsAlert.id, emblem.id, map.id],
      arcIds: [joinsArc.id, mapArc.id],
      budget: 20,
    },
    [
      {
        key: 'bridge-ride',
        title: 'Bridge at dusk',
        action:
          'Riya rides her e-bike toward the camera along the bike lane on the deck of the harbor bridge at dusk, pedaling steadily, a steel bridge tower and its cables rising behind her and slow traffic in the lanes beside her. Earbuds in, courier bag across her chest.',
        // Image models read framing words, not camera jargon: "tracking shot" alone gave cropped
        // wheels and a rider beside the bridge rather than on it. A side-on shot moving with her
        // came out as riding in place, so the camera stays still and she rides toward it.
        camera:
          'Static wide shot from road level in the bike lane ahead of her, at a three-quarter front angle. She starts in the middle distance and comes closer, her whole body and the entire bike, both wheels on the road, in frame the whole time.',
        audioNotes: 'Bike tires humming on steel, passing traffic, wind off the water.',
        cast: [kit.cast(riya, riyaStreet)],
        locationId: bridge.id,
      },
      {
        key: 'the-crack',
        title: 'The crack',
        // "Her bike" alone drew motorcycles, so the shot names the bicycle from the ride. Its
        // keyframe is the ride's last frame, so the ride flows straight into it with no cut.
        action:
          'Riya rides on toward the camera until a jagged violet crack tears open across the sky above the bridge tower behind her. She brakes her black electric bicycle hard, plants one foot on the road and twists round to stare up at it, still astride the bicycle.',
        camera:
          'Continues from the last shot with the same view: from road level in the bike lane ahead of her at a three-quarter front angle, her whole body and the entire bicycle in frame, the camera easing to a stop as she brakes.',
        dialogue: [kit.line(riya, "Okay. That's new.", 'Under her breath')],
        audioNotes: 'Brakes squealing, then a low rising hum from the sky.',
        cast: [kit.cast(riya, riyaStreet)],
        locationId: bridge.id,
      },
      {
        key: 'the-catch',
        title: 'The catch',
        // Without "road level" and a nearby van the image model drew aerial views with a giant
        // Riya and a toy van, or put her on a ledge above the bridge. Its keyframe is the last
        // frame of the crack seen from beside her, so she is still on the bicycle she stopped.
        action:
          'Still astride her black electric bicycle in the bike lane, Riya sees a long steel girder tumble out of the crack toward a stalled plain white delivery van with no badges, a few steps from her among stopped cars. She throws up one hand, cyan lightning races down her arm, and the girder stops in mid-air just above the van roof. She swings it down onto an empty lane. The crack stays wide open and crackling in the sky the whole time.',
        // Left to itself the clip closed the crack, which Silas seals later in "The watcher".
        camera:
          'Low-angle wide shot from road level beside the bike lane, Riya full body on her black electric bicycle on the left, the van a few steps away on the right, the crack glowing above the bridge tower behind them, slow push in as the girder stops.',
        dialogue: [kit.line(riya, 'Not today.', 'Through gritted teeth')],
        audioNotes:
          'Snapping steel, an electric crackle, the girder groaning in the air, a heavy clang as it lands.',
        cast: [kit.cast(riya, riyaStreet)],
        locationId: bridge.id,
      },
      {
        key: 'bulwark-arrives',
        title: 'Bulwark arrives',
        // Its keyframe is the last frame of the catch with Marcus running in, so he arrives on
        // screen rather than appearing beside her.
        action:
          'Marcus runs in from between the stopped cars, plants himself beside Riya as she steps off her bicycle, and raises a translucent amber hexagonal hard-light shield from the bracer on his left forearm over them both as small chunks of steel rain down from the crack. He glances at the last cyan sparks fading on her hand. The crack stays wide open and crackling in the sky the whole time.',
        camera:
          'Continues from the last shot with the same view from road level in the bike lane, then a slow push in to a medium two-shot from the waist up, Riya on the left and Marcus on the right, as the debris bounces off the shield.',
        dialogue: [
          kit.line(marcus, "You've done that before.", 'Calm, half smiling'),
          kit.line(riya, 'Never in public.', 'Out of breath'),
        ],
        audioNotes: 'Debris pinging off the shield, the hum fading, sirens in the distance.',
        cast: [kit.cast(marcus, marcusArmor), kit.cast(riya, riyaStreet)],
        locationId: bridge.id,
      },
      {
        title: 'News alert',
        type: 'insert',
        durationSec: 4,
        insert: {
          layout: 'phone-screen',
          ...(newsAlert.blobKey ? { assetId: newsAlert.id } : {}),
        },
      },
      {
        key: 'the-watcher',
        title: 'The watcher',
        action:
          'High on top of a bridge tower as night falls, Silas draws a glowing violet line in the air with his brass quill, and the crack in the sky seals shut behind him.',
        // A shot that opens on the quill gives a keyframe without his face, and the video
        // model only sees that frame, so every shot opens with its whole cast in view.
        // Without the red warning light and the tiny cars far below, the image model drew
        // him as a giant on a post beside the road.
        camera:
          'Wide shot from the side, Silas full body standing on the flat top of the bridge tower beside its small red warning light, his face in profile, the bridge deck and its tiny cars far below him, the sealing crack in the sky behind him, slow push in.',
        dialogue: [kit.line(silas, 'A first draft. Next, the whole city.', 'Soft, amused')],
        audioNotes: 'Wind howling around the tower, the scratch of a quill, a deep hum fading out.',
        cast: [kit.cast(silas, silasCoat)],
        locationId: bridge.id,
      },
      {
        key: 'juno-knows',
        title: 'Juno knows',
        // A frontal wide framing had both of them talking to the camera, so the shot is a closer
        // profile two-shot and they keep their eyes on each other.
        action:
          "In Juno's garage lab, the bridge footage is frozen on the big monitor on Riya's glowing hands. Juno spins her stool around to face Riya, who stands a few steps away with her courier bag. They look at each other the whole time, never at the camera.",
        camera:
          'Medium two-shot from the knees up in profile, Juno on her stool on the left facing right and Riya on the right facing left, the frozen footage on the big monitor behind Juno, slow push in.',
        dialogue: [
          kit.line(juno, 'Were you going to tell me?', 'Fast, hurt'),
          kit.line(riya, 'I was working up to it.', 'Sheepish'),
        ],
        audioNotes: 'Computer fans, drone propellers humming, the click of a paused video.',
        cast: [kit.cast(juno, junoWorkshop), kit.cast(riya, riyaStreet)],
        locationId: lab.id,
      },
      {
        key: 'rooftop-offer',
        title: 'Rooftop offer',
        action:
          'On the open helipad of the tower rooftop at night, Marcus, out of his armor, holds out a small glowing cyan and amber Halcyon Guard emblem. Riya looks at it, then shakes her head and steps back, hands in her jacket pockets.',
        camera:
          'Medium-wide two-shot in profile, both of them full body, the lit skyline behind, slow push in.',
        dialogue: [
          kit.line(marcus, 'This city needs people who run toward the cracks.', 'Quiet, sincere'),
          kit.line(riya, "I'm a courier, not a hero.", 'Not meeting his eyes'),
        ],
        audioNotes: 'Wind, distant sirens, a helicopter far away.',
        // Two characters and the rooftop fill Veo's three reference images, so the place holds.
        cast: [kit.cast(marcus, marcusCivilian), kit.cast(riya, riyaStreet)],
        locationId: rooftop.id,
      },
      {
        key: 'suit-up',
        title: 'Suit up',
        // A frontal wide framing had both of them talking to the camera, so the shot is a closer
        // profile two-shot and they keep their eyes on each other.
        action:
          "In Juno's garage lab, Riya steps out from behind a workbench in a new navy suit and the wave emblem on her chest lights up cyan. Juno spins around on her stool to face her, grinning, three drones circling her head. They look at each other the whole time, never at the camera.",
        camera:
          'Medium two-shot from the knees up in profile, Riya standing on the left facing right and Juno on her stool on the right facing left, workbenches and neon strip lights behind them, slow push in.',
        dialogue: [
          kit.line(juno, 'Shock-proof, waterproof, and it matches your hair.', 'Fast, proud'),
          kit.line(riya, "Okay. I'm in.", 'Grinning'),
        ],
        audioNotes: 'Electric hum as the emblem lights, drone propellers, a radio playing softly.',
        cast: [kit.cast(riya, riyaSuit), kit.cast(juno, junoWorkshop)],
        locationId: lab.id,
      },
      {
        key: 'the-city-folds',
        title: 'The city folds',
        // The image model drew "a crack" as lightning, and any view back across the roof
        // showed the tower's big name sign, so the shot looks out over the skyline.
        action:
          'On the tower rooftop at night, Riya in her navy suit and Marcus in his armor run to the edge of the helipad and stop as a huge jagged tear of glowing violet light splits the sky like cracked glass over the whole skyline, the towers below bending toward it.',
        camera:
          'Wide shot from behind and to one side at the rooftop edge, looking out over the skyline with the rooftop building behind the camera, both full body in three-quarter profile so their faces show, the tear filling the sky ahead of them, slow push in.',
        dialogue: [
          kit.line(marcus, "He's folding the whole city.", 'Grim'),
          kit.line(riya, 'Not on my route.', 'Fierce, half smiling'),
        ],
        audioNotes: 'A deep rumble from the crack, wind, car alarms far below.',
        cast: [kit.cast(riya, riyaSuit), kit.cast(marcus, marcusArmor)],
        locationId: rooftop.id,
      },
      {
        key: 'into-the-fold',
        title: 'Into the fold',
        action:
          'Riya and Marcus run through a glowing violet portal and skid to a stop on a street that curves up into a violet sky, upside-down buildings hanging above them.',
        camera:
          'Wide shot facing the two of them, both full body, the glowing portal behind them and the street curling up into the violet sky above, one slow tilt up as they look up.',
        dialogue: [kit.line(riya, "Okay. That's newer.", 'Under her breath')],
        audioNotes: 'A deep whoosh, then eerie quiet and creaking stone.',
        cast: [kit.cast(riya, riyaSuit), kit.cast(marcus, marcusArmor)],
        locationId: fold.id,
      },
      {
        key: 'the-cartographer',
        title: 'The Cartographer',
        // Riya stays in the shot and runs for the map at the end, so she neither vanishes after
        // "Into the fold" nor appears from nowhere in "Overload". Its keyframe is the last frame
        // of "Into the fold" turned to face Silas. With three characters the fold image is the
        // one Veo leaves out, which only matters without the keyframe, and the map is described
        // the way its reference image shows it.
        action:
          'Silas stands on a floating slab of road beside a huge hand-drawn map of the city on old yellowed paper, covered in glowing violet ink lines, hanging in the air. He flicks three violet bolts from his quill at Riya and Marcus. Marcus steps in front of her and blocks each one with a translucent amber hexagonal hard-light shield from the bracer on his left forearm. On the third hit the shield cracks, and Riya sprints out from behind him toward the map.',
        camera:
          'Wide shot from the curving street, Riya and Marcus full body on the left, Silas and the map on the floating slab on the right, upside-down buildings in the violet sky above, slow push in as the shield cracks.',
        dialogue: [
          kit.line(silas, 'You walked into my drawing.', 'Amused'),
          kit.line(marcus, 'Riya, the map!', 'Straining'),
        ],
        audioNotes: 'Three sharp zaps, heavy impacts on the shield, a glassy crack.',
        cast: [kit.cast(riya, riyaSuit), kit.cast(marcus, marcusArmor), kit.cast(silas, silasCoat)],
        locationId: fold.id,
      },
      {
        key: 'overload',
        title: 'Overload',
        // Its keyframe is the exact last frame of "The Cartographer", her mid-leap past Silas, so
        // the landing happens on screen; a re-staged keyframe had her already at the map. With
        // Silas and the map the fold image is the one Veo leaves out, which only matters
        // without the keyframe.
        action:
          'Riya lands on the floating slab of road past Silas, runs the last steps to the huge map hanging in the air, presses both hands flat against it and pours glowing cyan lightning from her forearms and hands into its violet lines. The map burns bright cyan outward from her hands as Silas staggers back shielding his face.',
        camera:
          'Continues from the last shot with the same view, then a slow push in on Riya and the map as it burns, Silas beside them on the floating slab.',
        dialogue: [kit.line(riya, 'Your map. My rules.', 'Fierce')],
        audioNotes: 'An electric roar, paper burning, a rising whine.',
        cast: [kit.cast(riya, riyaSuit), kit.cast(silas, silasCoat)],
        locationId: fold.id,
        assetIds: [map.id],
      },
      {
        key: 'home',
        title: 'Home',
        // Marcus comes back with her, or he is last seen losing in the fold. With three
        // characters the rooftop image is the one Veo leaves out, which only matters without
        // the keyframe; the shot faces out over the skyline, away from the tower's name sign.
        action:
          "Riya and Marcus step out of a fading cyan flash onto the tower rooftop at night and Juno runs to meet them. The jagged violet tear in the sky above them shrinks shut like cracked glass mending, and a small burnt corner of the map drifts down into Riya's open hand.",
        camera:
          'Medium-wide shot of all three from the knees up, looking out over the lit skyline, the shrinking tear in the sky above them, slow push in as the corner lands in her hand.',
        dialogue: [
          kit.line(juno, 'Tell me that was the map.', 'Breathless'),
          kit.line(riya, "What's left of it.", 'Holding up the corner'),
        ],
        audioNotes: 'A soft boom as the tear seals, then quiet wind and distant sirens.',
        cast: [
          kit.cast(riya, riyaSuit),
          kit.cast(juno, junoWorkshop),
          kit.cast(marcus, marcusArmor),
        ],
        locationId: rooftop.id,
      },
      {
        key: 'tidewire',
        title: 'Tidewire',
        action:
          "At sunrise on the tower rooftop, Marcus pins the small glowing Halcyon Guard badge to the right shoulder of Riya's suit, the cyan wave emblem still glowing on her chest, while Juno's three silver drones circle overhead. The sun comes up over the harbor behind them.",
        // Facing out over the harbor keeps the tower's name sign out of the frame, and a
        // closer two-shot keeps both faces large enough for the lines.
        camera:
          'Medium two-shot at the rooftop edge looking out over the harbor, both of them from the thighs up, the sunrise behind them, slow push in.',
        dialogue: [
          kit.line(marcus, 'Welcome to the Guard.', 'Warm'),
          kit.line(riya, 'Call me Tidewire.', 'Grinning'),
        ],
        audioNotes: 'Morning wind, gulls, drone propellers, a soft hum as the emblem lights.',
        cast: [kit.cast(marcus, marcusArmor), kit.cast(riya, riyaSuit)],
        locationId: rooftop.id,
      },
      {
        key: 'next-time',
        title: 'Next time',
        action:
          'Late at night on top of a bridge tower, Silas draws a violet line across a fresh sheet of paper. Far below, the road opens into violet light under a lone lit night bus, and the bus sinks through and is gone.',
        // As in the watcher: his face has to show in the keyframe, and the warning light and
        // the tiny bus keep him from being drawn as a giant. A view from behind put him on a
        // low block beside the road.
        camera:
          'Static wide shot from the side, Silas full body standing high up on the flat top of the bridge tower beside its small red warning light under the night sky, his face in profile as he looks down, the sheet of paper in one hand and his quill in the other, the bridge deck far below him with one tiny lit bus driving on it, the road under the bus just starting to glow violet.',
        dialogue: [kit.line(silas, 'Second draft.', 'Soft, pleased')],
        audioNotes: 'Wind around the tower, a bus engine far below, a deep hum, then silence.',
        cast: [kit.cast(silas, silasCoat)],
        locationId: bridge.id,
      },
    ],
    'first-spark'
  );

  kit.story(
    {
      title: 'The Night Bus',
      logline:
        "A night bus vanishes into a fold on the harbor bridge, and the Guard follow the Cartographer's second map to bring it home.",
      kind: 'sequel',
      cast: [
        kit.cast(riya, riyaSuit),
        kit.cast(marcus, marcusArmor),
        kit.cast(juno, junoWorkshop),
        kit.cast(silas, silasCoat),
      ],
      locationIds: [lab.id, fold.id],
      assetIds: [map.id],
      arcIds: [mapArc.id],
      budget: 10,
    },
    [
      {
        title: 'The second map',
        action:
          'Juno spins a hologram of the harbor bridge with one fresh violet line across it while Riya, in her suit, and Marcus lean over the workbench to study it.',
        camera: 'Over-the-shoulder shot through the hologram, rack focus to their faces.',
        dialogue: [
          kit.line(juno, "He's drawing again. The bus is inside the fold.", 'Fast, worried'),
          kit.line(marcus, 'Then we go and get it.', 'Decided'),
        ],
        audioNotes: 'Computer fans, the hologram buzzing, drones beeping.',
        cast: [
          kit.cast(juno, junoWorkshop),
          kit.cast(riya, riyaSuit),
          kit.cast(marcus, marcusArmor),
        ],
        locationId: lab.id,
      },
      {
        title: 'Through the road',
        action:
          'Riya, Marcus and Juno step through a violet portal onto a street that bends up into the sky. High above them, the night bus rests on a curled street, its lights still on.',
        camera:
          'Behind the three of them as they step through, then crane up to show the bus overhead.',
        dialogue: [kit.line(riya, 'Found our bus.', 'Relieved')],
        audioNotes: 'A deep whoosh, then eerie silence and creaking stone.',
        cast: [
          kit.cast(riya, riyaSuit),
          kit.cast(marcus, marcusArmor),
          kit.cast(juno, junoWorkshop),
        ],
        locationId: fold.id,
      },
      {
        title: 'On the roof',
        action:
          'Silas steps onto the roof of the night bus with a new map in one hand, sketching glowing violet lines with his quill as the street behind the heroes folds shut.',
        camera: 'Slow dolly toward Silas, the heroes small in the foreground.',
        dialogue: [kit.line(silas, 'Every city needs a second draft.', 'Amused')],
        audioNotes: 'Scratching quill, stone grinding as the street folds.',
        cast: [kit.cast(silas, silasCoat), kit.cast(riya, riyaSuit), kit.cast(marcus, marcusArmor)],
        locationId: fold.id,
        assetIds: [map.id],
        chainFromPrevious: true,
      },
      {
        title: 'Last stop',
        action:
          "Marcus's shield blocks a violet line while Riya drives cyan lightning into the new map, and Juno's drones tow the night bus back out through the portal as the fold collapses into light.",
        camera: 'Fast push in on Riya, then a wide shot as the fold dissolves.',
        dialogue: [kit.line(riya, 'Next stop, home.', 'Fierce')],
        audioNotes: 'Electric roar, paper burning, a final bright boom.',
        cast: [kit.cast(riya, riyaSuit), kit.cast(marcus, marcusArmor), kit.cast(silas, silasCoat)],
        locationId: fold.id,
        assetIds: [map.id],
      },
    ]
  );

  return kit.build({
    characters: [riya, marcus, juno, silas],
    locations: [bridge, rooftop, lab, fold],
    assets: [emblem, newsAlert, map],
    canon: [
      kit.canon('Riya has kept her powers secret from everyone, even Juno.'),
      kit.canon('The Cartographer can only open a fold where he has drawn it on his map.'),
      kit.canon("Marcus's shield cracks after three heavy hits in a row."),
    ],
    arcs: [joinsArc, mapArc],
  });
};

export interface MovieSample {
  id: string;
  name: string;
  /** One line for the sample picker. */
  summary: string;
  /** Folder of the sample's media and manifest.json, served next to the app. */
  mediaPath?: string;
  create: (ids: SampleIds, media?: MovieSampleMedia) => MovieSampleBuild;
}

export const MOVIE_SAMPLES: readonly MovieSample[] = [
  {
    id: 'halcyon-guard',
    name: 'Halcyon Guard',
    summary:
      'Superhero team, widescreen, English. A finished story to play and export, and a second one scripted for you to render.',
    mediaPath: '/movie-samples/halcyon-guard/',
    create: createHalcyonGuardSample,
  },
];
