import { createMovieUniverse } from './defaults';
import type { MovieIdFactory, MovieLook, MovieUniverseBundle } from './types';

/** A text-only demo universe. Reference images are left for the user to add. */
export const createSampleUniverse = ({
  newId,
  now,
}: {
  newId: MovieIdFactory;
  now: number;
}): MovieUniverseBundle => {
  const universe = createMovieUniverse({
    id: newId(),
    now,
    name: 'Sheru Bhai Universe',
    description: "Sample universe with Sheru Bhai, Bholu, Tiger Tony and Bholu's Maa.",
    styleBlock:
      'Premium cinematic 3D animated feature film, highly detailed realistic fur and fabric, vertical 9:16.',
    language: 'hi-IN',
    defaults: {
      draftModel: null,
      finalModel: null,
      imageModel: null,
      aspectRatio: '9:16',
      resolution: '720p',
      generateAudio: true,
    },
  });
  const universeId = universe.id;
  const look = (name: string, description: string): MovieLook => ({
    id: newId(),
    name,
    description,
    referenceAssetIds: [],
  });
  const character = (
    name: string,
    bible: string,
    voice: string,
    looks: MovieLook[],
    relationships = ''
  ) => ({
    id: newId(),
    universeId,
    name,
    aliases: [],
    bible,
    voice,
    traits: '',
    relationships,
    looks,
  });
  const hypercarId = newId();

  return {
    universe,
    world: {
      characters: [
        character(
          'Sheru Bhai',
          'Lion Man, about 7 ft tall, broad muscular humanoid body with human hands, golden lion head with a thick dark-golden mane with deep brown tips, amber-gold eyes, strong jaw, small vertical scar above the left eyebrow, gold lion-head signet ring on the right index finger.',
          'Deep, slow, powerful bass.',
          [
            look(
              'Royal suit',
              'Black velvet three-piece suit with gold-embroidered lapels, gold chain with a lion pendant, diamond gold watch.'
            ),
            look(
              'Beggar disguise',
              'Faded brown woolen shawl over the head, round spectacles, torn grey kurta-pyjama, wooden walking stick.'
            ),
            look('Revealed', 'Mane free, torn grey kurta, no shawl or spectacles.'),
          ]
        ),
        character(
          'Bholu',
          'Young, stocky, slightly chubby Bear Man with chocolate-brown fur, round ears and kind dark-brown eyes. He has NO mane.',
          'Warm, calm, medium-pitched young male.',
          [
            look(
              'Delivery uniform',
              'Plain orange t-shirt with no text, navy cargo pants, grey sneakers, orange backpack, black digital watch.'
            ),
          ],
          "Son of Bholu's Maa."
        ),
        character(
          'Tiger Tony',
          'Lean Tiger Man with pale green eyes and a diamond stud in his left ear.',
          'Fast, mocking, slightly high-pitched.',
          [
            look(
              'Influencer',
              'Red studded leather jacket, black t-shirt, ripped jeans, white sneakers, gold chains, phone on a selfie stick.'
            ),
          ]
        ),
        character(
          "Bholu's Maa",
          'Elderly Bear Woman with a greying muzzle.',
          '',
          [look('Saree', 'Cream cotton saree with a maroon border.')],
          'Mother of Bholu.'
        ),
      ],
      locations: [
        {
          id: newId(),
          universeId,
          name: 'Marble mansion',
          description: 'A grand marble mansion.',
          referenceAssetIds: [],
        },
        {
          id: newId(),
          universeId,
          name: 'Seaside café promenade',
          description: 'A seaside café promenade at sunset.',
          referenceAssetIds: [],
        },
      ],
      assets: [
        {
          id: hypercarId,
          universeId,
          lineageId: hypercarId,
          version: 1,
          kind: 'image',
          origin: 'upload',
          name: 'Gold hypercar',
          description: 'A gold hypercar.',
          tags: ['vehicle'],
          createdAt: now,
        },
      ],
      canon: [
        {
          id: newId(),
          universeId,
          text: 'Tony now knows the old man was Sheru Bhai.',
          status: 'active',
          createdAt: now,
        },
        {
          id: newId(),
          universeId,
          text: 'Bholu owns the gold car.',
          status: 'active',
          createdAt: now,
        },
      ],
      arcs: [
        {
          id: newId(),
          universeId,
          title: "Bholu's rise",
          description: '',
          beats: [],
          status: 'open',
        },
      ],
    },
    stories: [],
    scenes: [],
    takes: [],
  };
};
