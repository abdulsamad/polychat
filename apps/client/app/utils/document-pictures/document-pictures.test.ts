// Bundle with esbuild, then run node's test runner (see chat-context.test.ts for the command).
// What the browser draws is not tested here: a stand-in takes its place.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PPTX_MEDIA_TYPE } from '@/utils';
import { describeDataFile, labelPicture } from '../python/chat-files';
import { openDocument } from '../python/document-text';
import { relations, zip } from '../python/workbook.test-helper';
import { planPicture } from './draw';
import { readImageHeader } from './image-size';
import { readPictures, shareRoom, type DrawPicture, type PicturesRequest } from './read';

type Link = [id: string, type: string, target: string];
type Parts = Record<string, string | Uint8Array>;

const png = (width: number, height: number, more = 0) => {
  const bytes = Buffer.alloc(33 + more);
  bytes.write('\x89PNG\r\n\x1a\n', 'latin1');
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return new Uint8Array(bytes);
};

const jpeg = (width: number, height: number, orientation = 0, padding = 0) => {
  const segment = (marker: number, content: Buffer) => {
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(content.length + 2, 2);
    return Buffer.concat([head, content]);
  };
  const exif = Buffer.from([
    ...Buffer.from('Exif\0\0MM\0*\0\0\0\x08', 'latin1'),
    ...[0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0],
  ]);
  const frame = Buffer.from([8, height >> 8, height & 255, width >> 8, width & 255, 3]);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      ...(orientation ? [segment(0xe1, exif)] : []),
      ...Array.from({ length: Math.ceil(padding / 60_000) }, () =>
        segment(0xe2, Buffer.alloc(60_000))
      ),
      segment(0xc0, frame),
    ])
  );
};

const gif = (width: number, height: number, frameWidth: number) => {
  const bytes = Buffer.alloc(31);
  bytes.write('GIF89a');
  bytes.writeUInt16LE(width, 6);
  bytes.writeUInt16LE(height, 8);
  bytes.set([0x21, 0xf9, 4, 0, 0, 0, 0, 0, 0x2c], 13);
  bytes.writeUInt16LE(frameWidth, 26);
  bytes.writeUInt16LE(height, 28);
  return new Uint8Array(bytes);
};

interface PicOptions {
  alt?: string;
  crop?: string;
  shown?: string;
  size?: [number, number];
  hidden?: boolean;
}

const CM = 360_000;
const pic = (id: string, { alt, crop = '', shown = '', size = [10, 8], hidden }: PicOptions = {}) =>
  `<p:pic><p:nvPicPr><p:cNvPr id="1" name="x"${alt ? ` descr="${alt}"` : ''}${hidden ? ' hidden="1"' : ''}/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/>${crop}<a:stretch/></p:blipFill><p:spPr><a:xfrm ${shown}><a:off x="1" y="1"/><a:ext cx="${size[0] * CM}" cy="${size[1] * CM}"/></a:xfrm></p:spPr></p:pic>`;

const deck = (slides: { xml: string; links?: Link[] }[], parts: Parts = {}) =>
  zip({
    '_rels/.rels': relations([['r', 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': `<p:presentation>${slides.map((_, at) => `<p:sldId r:id="s${at}"/>`).join('')}</p:presentation>`,
    'ppt/_rels/presentation.xml.rels': relations(
      slides.map((_, at): Link => [`s${at}`, 'slide', `slides/slide${at}.xml`])
    ),
    ...Object.fromEntries(
      slides.flatMap(({ xml, links = [] }, at) => [
        [`ppt/slides/slide${at}.xml`, `<p:sld>${xml}</p:sld>`],
        [`ppt/slides/_rels/slide${at}.xml.rels`, relations(links)],
      ])
    ),
    ...parts,
  });

const image = (id: string, name = id): Link => [id, 'image', `../media/${name}.png`];
const toBase64 = (bytes: Uint8Array) => `data:x;base64,${Buffer.from(bytes).toString('base64')}`;

const draw: DrawPicture = async () => new Blob(['jpeg']);
const read = async (
  bytes: Uint8Array,
  options: Partial<PicturesRequest & { draw: DrawPicture; kind: 'word' | 'powerpoint' }> = {}
) => {
  const { kind = 'powerpoint', draw: drawing = draw, ...request } = options;
  const [seen] = await readPictures(
    {
      files: [{ kind, file: toBase64(bytes), maxChars: 100_000 }],
      room: 20,
      isTouch: false,
      isDrawing: true,
      ...request,
    },
    drawing
  );
  assert.ok(seen);
  return seen;
};
const numbersOf = ({ images }: { images: { number: number }[] }) =>
  images.map(({ number }) => number);

test('each picture has a number in the text and the same one on what is sent', async () => {
  const seen = await read(
    deck(
      [
        { xml: pic('a', { alt: 'Company logo' }), links: [image('a', 'logo')] },
        {
          xml: pic('b') + pic('a', { alt: 'Company logo' }),
          links: [image('a', 'logo'), image('b', 'chart')],
        },
      ],
      { 'ppt/media/logo.png': png(300, 200), 'ppt/media/chart.png': png(900, 600) }
    )
  );
  assert.equal(
    seen.text,
    '## Slide 1\n\n[Picture 1: Company logo]\n\n## Slide 2\n\n[Picture 2]\n\n[Picture 1: Company logo]'
  );
  // A logo on every slide is one picture, and goes once.
  assert.deepEqual([seen.pictures, seen.hasRepeatedPictures], [2, true]);
  assert.deepEqual(
    seen.images.map((picture) => labelPicture(picture, 'deck.pptx')),
    ['Picture 1, on slide 1, on slide 2 of deck.pptx:', 'Picture 2, on slide 2 of deck.pptx:']
  );
  assert.equal(atob(seen.images[0].data), 'jpeg');
});

test('over the limit the largest go, in the order of the text, and the others are named', async () => {
  const ids = Array.from({ length: 30 }, (_, at) => `p${at}`);
  const seen = await read(
    deck(
      ids.map((id, at) => ({ xml: pic(id, { size: [at < 25 ? 2 : 20, 2] }), links: [image(id)] })),
      Object.fromEntries(ids.map((id) => [`ppt/media/${id}.png`, png(400, 300)]))
    )
  );
  assert.equal(seen.sent, 20);
  assert.deepEqual(numbersOf(seen), [
    ...Array.from({ length: 15 }, (_, at) => at + 1),
    ...[26, 27, 28, 29, 30],
  ]);
  assert.match(seen.text, /Slide 15\n\n\[Picture 15\]\n\n## Slide 16\n\n\[Picture 16, not sent\]/);
});

test('five hundred pictures stay within the limits', async () => {
  const ids = Array.from({ length: 500 }, (_, at) => `p${at}`);
  const seen = await read(
    deck(
      [{ xml: ids.map((id) => pic(id)).join(''), links: ids.map((id) => image(id)) }],
      Object.fromEntries(ids.map((id) => [`ppt/media/${id}.png`, png(400, 300)]))
    )
  );
  assert.deepEqual([seen.pictures, seen.sent], [500, 20]);
});

test('only pictures that every browser draws are opened, by their bytes and never their name', async () => {
  const drawn: string[] = [];
  const parts: Record<string, Uint8Array> = {
    good: png(400, 300),
    // A small file that decodes to 3.6 GB.
    huge: png(30_000, 30_000),
    svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
    text: Buffer.from('Not a picture at all, whatever it is called.'),
    line: png(900, 3),
    wmf: Buffer.from([0xd7, 0xcd, 0xc6, 0x9a, ...Array(80).fill(0)]),
    tiff: Buffer.from('II*\0'.padEnd(80, '\0')),
  };
  const names = Object.keys(parts);
  const seen = await read(
    deck(
      [{ xml: names.map((name) => pic(name)).join(''), links: names.map((name) => image(name)) }],
      Object.fromEntries(names.map((name) => [`ppt/media/${name}.png`, parts[name]]))
    ),
    {
      draw: async (_bytes, { mediaType }, { path }) => {
        drawn.push(`${path} ${mediaType}`);
        return new Blob(['x']);
      },
    }
  );
  assert.deepEqual(drawn, ['ppt/media/good.png image/png']);
  assert.equal(seen.pictures, 7);
  assert.match(seen.text, /^## Slide 1\n\n\[Picture 1\]\n\n\[Picture 2, not sent\]/);
});

test('a large photo is refused on a phone alone, before it is decoded', async () => {
  const file = deck([{ xml: pic('a'), links: [image('a')] }], {
    'ppt/media/a.png': png(6_000, 5_000),
  });
  assert.equal((await read(file)).sent, 1);
  assert.equal((await read(file, { isTouch: true })).sent, 0);
});

test('links outside, hidden pictures, previews of files and tiny ones are never sent', async () => {
  const ole = `<p:graphicFrame><p:oleObj>${pic('a')}</p:oleObj></p:graphicFrame>`;
  const linked = '<p:pic><p:blipFill><a:blip r:link="out"/></p:blipFill></p:pic>';
  const seen = await read(
    deck(
      [
        {
          xml: `${ole}${linked}${pic('out')}${pic('a', { hidden: true })}${pic('a', { size: [0.3, 5] })}`,
          links: [image('a'), ['out', 'image', 'https://example.org/spy.png']],
        },
      ],
      { 'ppt/media/a.png': png(400, 300) }
    )
  );
  assert.deepEqual([seen.sent, seen.images.length], [0, 0]);
  assert.equal(seen.pictures, 5);
  // Without any sent the text is the one that other models get.
  assert.match(seen.text, /\[5 pictures\]$/);
});

test('a cropped picture is another one than the whole, and so is a turned one', async () => {
  const plans: ReturnType<typeof planPicture>[] = [];
  await read(
    deck(
      [
        {
          xml:
            pic('a') +
            pic('a', { crop: '<a:srcRect l="25000" r="25%" t="-5000"/>' }) +
            pic('a', { shown: 'rot="5400000" flipV="1"' }),
          links: [image('a')],
        },
      ],
      { 'ppt/media/a.png': png(1_000, 500) }
    ),
    {
      draw: async (_bytes, header, picture) => {
        plans.push(planPicture(header, header, picture));
        return new Blob(['x']);
      },
    }
  );
  assert.deepEqual(
    plans.map(({ from, turns, isMirrored }) => [
      from.x,
      from.width,
      from.height,
      turns,
      isMirrored,
    ]),
    [
      [0, 1_000, 500, 0, false],
      [250, 500, 500, 0, false],
      [0, 1_000, 500, 3, true],
    ]
  );
});

test('pictures are made small enough for every provider, and never larger', () => {
  const whole = { crop: { left: 0, top: 0, right: 0, bottom: 0 }, turns: 0, isMirrored: false };
  const plan = (width: number, height: number, orientation = 1, turns = 0) =>
    planPicture({ width, height }, { orientation }, { ...whole, turns });
  for (const [width, height] of [
    [8_000, 6_000],
    [20_000, 300],
    [1_500, 1_500],
    [40, 9_000],
  ]) {
    const { width: w, height: h } = plan(width, height);
    // Claude's tokens: a patch of 28 by 28 pixels each.
    assert.ok(Math.ceil(w / 28) * Math.ceil(h / 28) <= 1_568, `${w}x${h}`);
    assert.ok(Math.max(w, h) <= 1_568);
    assert.ok(Math.abs(w / h / (width / height) - 1) < 0.2);
  }
  assert.deepEqual([plan(300, 200).width, plan(300, 200).height], [300, 200]);
  // A phone's photo is turned by what it says itself, unless Office has turned it.
  assert.equal(plan(300, 200, 6).turns, 1);
  assert.equal(plan(300, 200, 6, 2).turns, 2);
});

test('the size is read from the first bytes of each kind', () => {
  const size = (bytes: Uint8Array) => {
    const header = readImageHeader(bytes);
    return header && [header.width, header.height];
  };
  assert.deepEqual(size(png(640, 480)), [640, 480]);
  assert.deepEqual(size(jpeg(4_000, 3_000)), [4_000, 3_000]);
  assert.equal(readImageHeader(jpeg(40, 30, 6))?.orientation, 6);
  assert.ok(readImageHeader(jpeg(40, 30, 6))?.exifAt);
  // A frame that is larger than the picture it is in.
  assert.deepEqual(size(gif(10, 10, 60_000)), [60_000, 10]);
  const webp = Buffer.alloc(40);
  webp.write('RIFF    WEBPVP8X');
  webp.writeUIntLE(1_999, 24, 3);
  webp.writeUIntLE(999, 27, 3);
  assert.deepEqual(size(webp), [2_000, 1_000]);
  const bmp = Buffer.alloc(40);
  bmp.write('BM');
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(20, 18);
  bmp.writeInt32LE(-10, 22);
  assert.deepEqual(size(bmp), [20, 10]);
  for (const bytes of [png(640, 480).subarray(0, 18), jpeg(9, 9).subarray(0, 8), png(0, 5)]) {
    assert.equal(size(bytes), undefined);
  }
  assert.equal(size(new Uint8Array()), undefined);
});

test('a photo with a lot before its size is still read', async () => {
  const seen = await read(
    deck([{ xml: pic('a'), links: [image('a')] }], {
      'ppt/media/a.png': jpeg(400, 300, 1, 300_000),
    })
  );
  assert.equal(seen.sent, 1);
});

test('pictures in the header, tables, groups, notes and lists of a Word file are found', async () => {
  const drawing = (id: string, alt = '') =>
    `<w:r><w:drawing><wp:inline><wp:docPr descr="${alt}"/>${pic(id).replaceAll('p:', 'pic:')}</wp:inline></w:drawing></w:r>`;
  const names = ['logo', 'cell', 'group', 'note', 'vml'];
  const media = names.map((name): Link => [name, 'image', `media/${name}.png`]);
  const file = zip({
    '_rels/.rels': relations([['r', 'officeDocument', 'word/document.xml']]),
    'word/document.xml': `<w:document><w:tbl><w:tr><w:tc><w:p>${drawing('cell', 'Site plan')}</w:p></w:tc><w:tc><w:p><w:r><w:t>Plan</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:drawing><wpg:wgp>${pic('group', { size: [0.01, 0.01] })}</wpg:wgp></w:drawing></w:r></w:p><w:p><w:r><w:t>See</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p><w:p><w:r><w:pict><v:shape><v:imagedata r:id="vml" cropleft="16384f"/></v:shape></w:pict></w:r></w:p><w:p><w:r><w:object><v:shape><v:imagedata r:id="cell"/></v:shape><o:OLEObject/></w:object></w:r></w:p></w:document>`,
    'word/_rels/document.xml.rels': relations([
      ...media,
      ['h', 'header', 'header1.xml'],
      ['f', 'footnotes', 'footnotes.xml'],
    ]),
    'word/header1.xml': `<w:hdr><w:p>${drawing('logo')}</w:p></w:hdr>`,
    'word/_rels/header1.xml.rels': relations(media),
    'word/footnotes.xml': `<w:footnotes><w:footnote w:id="1"><w:p>${drawing('note')}</w:p></w:footnote></w:footnotes>`,
    'word/_rels/footnotes.xml.rels': relations(media),
    ...Object.fromEntries(names.map((name) => [`word/media/${name}.png`, png(400, 300)])),
  });
  const crops: number[] = [];
  const seen = await read(file, {
    kind: 'word',
    draw: async (_bytes, _header, { crop }) => {
      crops.push(crop.left);
      return new Blob(['x']);
    },
  });
  assert.deepEqual(
    seen.images.map((picture) => labelPicture(picture, 'a.docx')),
    [
      'Picture 1, in the page header of a.docx:',
      'Picture 2 of a.docx:',
      'Picture 3 of a.docx:',
      'Picture 4, in a footnote of a.docx:',
      'Picture 5 of a.docx:',
    ]
  );
  assert.deepEqual(crops, [0, 0, 0, 0, 0.25]);
  assert.match(
    seen.text,
    /^\[Page header: \[Picture 1\]\]\n\n\| \[Picture 2: Site plan\] \| Plan \|/
  );
  // The preview of the workbook inside the file.
  assert.match(seen.text, /\[Picture 6, not sent\]\[Embedded file, not shown\]$/);
});

test('a picture that fails to draw is said to be missing, and the others still go', async () => {
  const file = deck([{ xml: pic('a') + pic('b'), links: [image('a'), image('b')] }], {
    'ppt/media/a.png': png(400, 300),
    'ppt/media/b.png': png(400, 301),
  });
  const seen = await read(file, {
    draw: async (_bytes, { height }) => {
      if (height === 300) throw new Error('Damaged');
      return new Blob(['x']);
    },
  });
  assert.equal(seen.text, '## Slide 1\n\n[Picture 1, not sent]\n\n[Picture 2]');
  assert.deepEqual(numbersOf(seen), [2]);
});

test('the next largest picture takes the place of one that fails to draw', async () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const file = deck(
    [
      {
        xml: ids.map((id, at) => pic(id, { size: [20 - at, 10] })).join(''),
        links: ids.map((id) => image(id)),
      },
    ],
    Object.fromEntries(ids.map((id, at) => [`ppt/media/${id}.png`, png(400, 300 + at)]))
  );
  const tried: number[] = [];
  const send = (room: number, canDraw: (at: number) => boolean) => {
    tried.length = 0;
    return read(file, {
      room,
      draw: async (_bytes, { height }) => {
        tried.push(height - 300);
        if (!canDraw(height - 300)) throw new Error('Damaged');
        return new Blob(['x']);
      },
    });
  };
  const some = await send(3, (at) => at > 1);
  assert.deepEqual([numbersOf(some), some.sent, some.chosen], [[3, 4, 5], 3, 3]);
  assert.equal(
    some.text.match(/\[.*?\]/g)?.join(' '),
    '[Picture 1, not sent] [Picture 2, not sent] [Picture 3] [Picture 4] [Picture 5] [Picture 6, not sent]'
  );
  const none = await send(2, () => false);
  assert.deepEqual([none.sent, none.chosen], [0, 2]);
  // Not all of a file made to fail.
  assert.deepEqual(tried, [0, 1, 2, 3]);
  // One that would make the request too large leaves its place as well.
  const heavy = await read(file, {
    room: 2,
    draw: async (_bytes, { height }) => new Blob([new Uint8Array(height === 301 ? 9e5 : 5e5)]),
  });
  assert.deepEqual(numbersOf(heavy), [1, 3]);
});

test('a JPEG that gives a second size is never decoded, however far into it that is', async () => {
  const small = jpeg(100, 80);
  // The first of two sizes, or the last, may be the one within the limits.
  const big = jpeg(3_000, 3_000, 0, 300_000).subarray(2);
  const scan = [0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 7, 0xff, 0, 7, 0xff, 0xd0, 7];
  const end = [0xff, 0xd9];
  const join = (...parts: ArrayLike<number>[]) =>
    new Uint8Array(parts.flatMap((part) => Array.from(part)));
  const files = {
    honest: join(small, scan, end),
    // Phones put a second picture there.
    after: join(small, scan, end, big),
    second: join(small, big, scan, end),
    betweenScans: join(small, scan, big, scan, end),
    // Safari reads past an end that comes too early.
    early: join(small, end, big, scan, end),
    // Inside a part that readers may or may not skip.
    hidden: join(small, [0xff, 0xf0, 0, 12], jpeg(3_000, 3_000).subarray(2), scan, end),
  };
  const names = Object.keys(files);
  const drawn: string[] = [];
  const seen = await read(
    deck(
      [{ xml: names.map((name) => pic(name)).join(''), links: names.map((name) => image(name)) }],
      Object.fromEntries(Object.entries(files).map(([name, b]) => [`ppt/media/${name}.png`, b]))
    ),
    {
      draw: async (_bytes, _header, { path }) => {
        drawn.push(path!);
        return new Blob(['x']);
      },
    }
  );
  assert.deepEqual(drawn, ['ppt/media/honest.png', 'ppt/media/after.png']);
  assert.deepEqual(numbersOf(seen), [1, 2]);
});

test('a picture with more bytes than a device may unpack is not sent in part', async () => {
  const file = deck([{ xml: pic('a'), links: [image('a')] }], {
    'ppt/media/a.png': png(400, 300, 11 * 1024 * 1024),
  });
  assert.equal((await read(file)).sent, 1);
  assert.equal((await read(file, { isTouch: true })).sent, 0);
});

test('a picture in hidden text is never sent', async () => {
  const drawing = pic('a').replaceAll('p:', 'pic:');
  const wordFile = (properties: string) =>
    zip({
      '_rels/.rels': relations([['r', 'officeDocument', 'word/document.xml']]),
      'word/document.xml': `<w:document><w:p><w:r>${properties}<w:drawing><wp:inline>${drawing}</wp:inline></w:drawing></w:r><w:r><w:t>Text</w:t></w:r></w:p></w:document>`,
      'word/_rels/document.xml.rels': relations([['a', 'image', 'media/a.png']]),
      'word/media/a.png': png(400, 300),
    });
  assert.equal((await read(wordFile(''), { kind: 'word' })).sent, 1);
  assert.equal((await read(wordFile('<w:rPr><w:vanish/></w:rPr>'), { kind: 'word' })).sent, 0);
});

test('a damaged file keeps no other from being read', async () => {
  const file = deck([{ xml: pic('a'), links: [image('a')] }], {
    'ppt/media/a.png': png(400, 300),
  });
  const files = [new Uint8Array(3_000), file].map((bytes) => ({
    kind: 'powerpoint' as const,
    file: toBase64(bytes),
    maxChars: 1_000,
  }));
  const seen = await readPictures({ files, room: 20, isTouch: false, isDrawing: true }, draw);
  assert.deepEqual([seen[0], seen[1]?.sent], [undefined, 1]);
});

test('counting before a message is sent gives the number that is sent, without drawing', async () => {
  const file = deck([{ xml: pic('a') + pic('b'), links: [image('a'), image('b')] }], {
    'ppt/media/a.png': png(400, 300),
    'ppt/media/b.png': png(9, 9),
  });
  const counted = await read(file, { isDrawing: false, draw: () => assert.fail() });
  assert.deepEqual([counted.pictures, counted.sent], [2, 1]);
});

test('files share the room, and what one leaves goes to the others', () => {
  assert.deepEqual(shareRoom([50, 3], 20), [17, 3]);
  assert.deepEqual(
    shareRoom([50, 50, 50], 20),
    [7, 6, 7].sort((a, b) => b - a)
  );
  assert.deepEqual(shareRoom([5, 5], -1), [0, 0]);
});

test('the text says which pictures the model has, and which it lacks', async () => {
  const file = deck([{ xml: pic('a') + pic('b'), links: [image('a'), image('b')] }], {
    'ppt/media/a.png': png(400, 300),
    'ppt/media/b.png': png(9, 9),
  });
  const attachment = {
    name: 'deck.pptx',
    size: file.length,
    mediaType: PPTX_MEDIA_TYPE,
    dataUrl: toBase64(file),
  };
  const describe = async (seen?: Awaited<ReturnType<typeof read>>) =>
    describeDataFile(attachment, undefined, undefined, seen);
  assert.match(await describe(), /no text, only 2 pictures that you can't see/);
  assert.match(
    await describe(await read(file)),
    /no text, only 2 pictures\. 1 of them is sent after this text, and you can't see those marked "not sent"/
  );
  const none = await read(file, { room: 0 });
  assert.equal(await describe(none), await describe());
});

test('marks that a file forges name no picture', async () => {
  const seen = await openDocument(
    deck([
      {
        xml: '<p:sp><p:txBody><a:p><a:r><a:t>Picture&#1;0&#1; and Picture&#1;99&#1;</a:t></a:r></a:p></p:txBody></p:sp><p:pic><p:cNvPr descr="Picture&#1;7&#1;"/><a:blip/></p:pic>',
      },
    ]),
    'powerpoint',
    1_000
  );
  assert.equal(seen.pictures.length, 1);
  // eslint-disable-next-line no-control-regex
  assert.doesNotMatch(seen.document.text + seen.describe(new Set([1])).text, /\u0001/);
});
