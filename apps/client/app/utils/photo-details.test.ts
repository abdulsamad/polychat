// The client has no test runner, and node cannot resolve the `@/` alias or extensionless imports,
// so bundle first (esbuild reads the alias from the tsconfig), then run with node's test runner:
//   esbuild apps/client/app/utils/photo-details.test.ts --bundle --platform=node --format=esm \
//     --tsconfig=apps/client/tsconfig.json '--external:node:*' --outfile=/tmp/photo-details.test.mjs
//   node --test /tmp/photo-details.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { getPictureType, removePhotoDetails } from './photo-details';

test('a picture is known by its bytes, whatever it was labeled', () => {
  const typeOf = (start: string) => getPictureType(Buffer.from(start, 'latin1'));
  assert.equal(typeOf('\xff\xd8\xff\xe0'), 'image/jpeg');
  assert.equal(typeOf('\x89PNG\r\n\x1a\n'), 'image/png');
  assert.equal(typeOf('RIFF\0\0\0\0WEBP'), 'image/webp');
  assert.equal(typeOf('GIF89a'), 'image/gif');
});

/** 24 by 16 pictures made by Pillow: a progressive JPEG, and a GIF of two frames. */
const pictures = {
  jpeg:
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZG' +
    'NywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09P' +
    'T09PT09PT09PT09PT09PT09PT09PT09PT0//wgARCAAQABgDASIAAhEBAxEB/8QAGAAAAgMAAAAAAAAAAAAAAAAA' +
    'AAUCAwb/xAAWAQEBAQAAAAAAAAAAAAAAAAAEAgX/2gAMAwEAAhADEAAAAV81ru1UGiMQH//EABcQAAMBAAAAAAAA' +
    'AAAAAAAAAAABEAX/2gAIAQEAAQUCFc6f/8QAGxEAAQQDAAAAAAAAAAAAAAAAEQABAxQCBGH/2gAIAQMBAT8Bm27G' +
    'DxAFUur/xAAbEQABBAMAAAAAAAAAAAAAAAAAAwQRFAESYf/aAAgBAgEBPwF2xro5U2mCxw//xAAXEAADAQAAAAAA' +
    'AAAAAAAAAAADECCB/9oACAEBAAY/AoJi/8QAGBAAAgMAAAAAAAAAAAAAAAAAABBBgfD/2gAIAQEAAT8hJvS1/9oA' +
    'DAMBAAIAAwAAABAzz//EABsRAAEEAwAAAAAAAAAAAAAAABEAATFRIeHw/9oACAEDAQE/EKsmSYcwGq1yNr//xAAb' +
    'EQACAwADAAAAAAAAAAAAAAABEQAxUSHh8P/aAAgBAgEBPxDMxwlZAtnZ4fU//8QAFBABAAAAAAAAAAAAAAAAAAAA' +
    'IP/aAAgBAQABPxBT/wD/2Q==',
  png:
    'iVBORw0KGgoAAAANSUhEUgAAABgAAAAQAgMAAABxSlcGAAAADFBMVEX63AAAoAD/AAAAAP/9nehSAAAAHUlEQVR4' +
    '2mNcxcCwmoGBiYGBgYEUivE/AwMjGfoA0A8CdBVt6K8AAAAASUVORK5CYII=',
  webp:
    'UklGRloAAABXRUJQVlA4IE4AAADwAgCdASoYABAALrV2u12jqampiYC0S1AE6AIbtIragAD+2M2buCXfHdj+N/0K' +
    'v/82tf/8r5r/Nl//XAdgf+Hhn/F/zb/OefmnvhTGQAA=',
  gif:
    'R0lGODlhGAAQAIEAAPrcAACgAP8AAAAA/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAGAAQAAAIVgAF' +
    'CBxIUGCAgwgTHizIUIDChwEaFoSoUCJBigktDsSIUKNBjhE9ggypceSAkyhTngTAsqVLlipjDnhJE4BMlTVf3kyZ' +
    '0+VOlD1b/lwZ1ObQokZ/Ig0IACH5BAEKAAQALAAAAAAYABAAgfrcAACgAP8AAAAA/whWAAEIHEhQ4ICDCBMeLMgQ' +
    'gMKHAxoWhKhQIkGKCS0OxIhQo0GOET2CDKlxZICTKFOeFMCypUuWKmMGeElTgEyVNV/eTJnT5U6UPVv+XBnU5tCi' +
    'Rn8iDQgAOw==',
};
const read = (name: keyof typeof pictures) => Buffer.from(pictures[name], 'base64');
const SECRET = 'SECRET-PLACE-48.8584';
const secret = Buffer.from(SECRET);

const clean = (bytes: Uint8Array) => {
  const cleaned = removePhotoDetails(bytes);
  assert.ok(cleaned);
  const text = Buffer.from(cleaned).toString('latin1');
  assert.ok(!text.includes('SECRET'), 'a detail is left');
  return Buffer.from(cleaned);
};

/** EXIF as cameras write it: an orientation, a text, and a small copy after them. */
const exif = (orientation: number, order: 'II' | 'MM' = 'II') => {
  const bytes = Buffer.alloc(8 + 2 + 2 * 12 + 4);
  const [u16, u32] =
    order === 'II'
      ? [bytes.writeUInt16LE.bind(bytes), bytes.writeUInt32LE.bind(bytes)]
      : [bytes.writeUInt16BE.bind(bytes), bytes.writeUInt32BE.bind(bytes)];
  bytes.write(order, 0, 'latin1');
  u16(42, 2);
  u32(8, 4);
  u16(2, 8);
  [0x010f, 2].forEach((value, index) => u16(value, 10 + index * 2));
  u32(secret.length, 14);
  u32(bytes.length, 18);
  [0x0112, 3].forEach((value, index) => u16(value, 22 + index * 2));
  u32(1, 26);
  u16(orientation, 30);
  return Buffer.concat([bytes, secret]);
};
const minimalExif = (orientation: number) =>
  Buffer.from(`4d4d002a0000000800010112000300000001000${orientation}000000000000`, 'hex');

const segment = (marker: number, ...content: (Buffer | string)[]) => {
  const body = Buffer.concat(content.map((part) => Buffer.from(part as string, 'latin1')));
  return Buffer.concat([
    Buffer.from([0xff, marker, (body.length + 2) >> 8, body.length + 2]),
    body,
  ]);
};
const icc = segment(0xe2, 'ICC_PROFILE\0\x01\x01', 'a color profile');
const jpegWith = (...segments: Buffer[]) => {
  const jpeg = read('jpeg');
  return Buffer.concat([jpeg.subarray(0, 2), ...segments, jpeg.subarray(2)]);
};

test('a JPEG loses every detail and keeps its picture to the byte', () => {
  const dirty = Buffer.concat([
    jpegWith(
      segment(0xe1, 'Exif\0\0', exif(1)),
      segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0', secret),
      segment(0xed, 'Photoshop 3.0\0', secret),
      segment(0xe2, 'MPF\0', secret),
      segment(0xeb, 'JP', secret),
      segment(0xfe, secret),
      segment(0xe0, 'JFXX\0', secret)
    ),
    // A motion photo's video, or a second picture.
    secret,
    jpegWith(segment(0xfe, secret)),
  ]);
  assert.deepEqual(clean(dirty), read('jpeg'));
});

test('a JPEG keeps its color profile, and its way up in a block of its own', () => {
  for (const order of ['II', 'MM'] as const) {
    const cleaned = clean(jpegWith(segment(0xe1, 'Exif\0\0', exif(6, order)), icc));
    assert.ok(cleaned.includes(icc));
    assert.ok(cleaned.includes(segment(0xe1, 'Exif\0\0', minimalExif(6))));
    assert.equal(cleaned.length, read('jpeg').length + icc.length + 36);
  }
});

test('browsers go by the first EXIF block of a JPEG, so a later one changes nothing', () => {
  const blocks = [exif(1), exif(8)].map((block) => segment(0xe1, 'Exif\0\0', block));
  assert.deepEqual(clean(jpegWith(...blocks)), read('jpeg'));
});

test('the small copy inside a JFIF header goes', () => {
  const jpeg = read('jpeg');
  const header = jpeg.subarray(2, 20);
  assert.equal(header.subarray(4, 8).toString(), 'JFIF');
  const withCopy = segment(0xe0, header.subarray(4, 16), Buffer.from([2, 3]), secret);
  assert.deepEqual(clean(Buffer.concat([jpeg.subarray(0, 2), withCopy, jpeg.subarray(20)])), jpeg);
});

test('a JPEG that was cut short keeps what there is of it', () => {
  const dirty = jpegWith(segment(0xe1, 'Exif\0\0', exif(3)));
  const cleaned = clean(dirty.subarray(0, -40));
  assert.deepEqual(cleaned.subarray(-60), dirty.subarray(-100, -40));
});

test('fill bytes inside the picture of a JPEG do not end it', () => {
  const jpeg = read('jpeg');
  const scan = jpeg.lastIndexOf(Buffer.from([0xff, 0xda]));
  const at = scan + 2 + jpeg.readUInt16BE(scan + 2) + 2;
  for (const odd of [
    [0xff, 0xff, 0xd0],
    [0xff, 0xff, 0xff, 0xd7],
    [0xff, 0xff, 0],
  ]) {
    const dirty = Buffer.concat([jpeg.subarray(0, at), Buffer.from(odd), jpeg.subarray(at)]);
    assert.deepEqual(clean(Buffer.concat([dirty, secret])), dirty);
  }
});

test('reserved segments of a JPEG go', () => {
  const reserved = [0x02, 0xbf, 0xc8, 0xf0, 0xfd].map((marker) => segment(marker, secret));
  assert.deepEqual(clean(jpegWith(...reserved)), read('jpeg'));
});

const chunk = (type: string, content: Buffer) => {
  const bytes = Buffer.alloc(content.length + 12);
  bytes.writeUInt32BE(content.length, 0);
  bytes.write(type, 4, 'latin1');
  content.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
};
const pngWith = (...chunks: Buffer[]) => {
  const png = read('png');
  return Buffer.concat([png.subarray(0, 33), ...chunks, png.subarray(33)]);
};

test('a PNG loses its texts, dates and unknown chunks, and keeps its colors', () => {
  const colors = chunk('gAMA', Buffer.from([0, 0, 177, 143]));
  const dirty = pngWith(
    colors,
    ...['tEXt', 'zTXt', 'iTXt', 'tIME', 'caBX', 'prIv'].map((type) => chunk(type, secret)),
    chunk('eXIf', exif(1))
  );
  assert.deepEqual(clean(Buffer.concat([dirty, secret])), pngWith(colors));
});

test('a PNG keeps its way up', () => {
  assert.deepEqual(clean(pngWith(chunk('eXIf', exif(6)))), pngWith(chunk('eXIf', minimalExif(6))));
});

const riffChunk = (type: string, content: Buffer) => {
  const header = Buffer.alloc(8);
  header.write(type, 0, 'latin1');
  header.writeUInt32LE(content.length, 4);
  return Buffer.concat([header, content, Buffer.alloc(content.length % 2)]);
};
const webpWith = (flags: number, before: Buffer[], after: Buffer[]) => {
  const features = Buffer.from([flags, 0, 0, 0, 23, 0, 0, 15, 0, 0]);
  const body = Buffer.concat([
    riffChunk('VP8X', features),
    ...before,
    read('webp').subarray(12),
    ...after,
  ]);
  const header = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1');
  header.writeUInt32LE(body.length + 4, 4);
  return Buffer.concat([header, body]);
};

test('a WebP loses its details, keeps its color profile, and says so in its header', () => {
  const profile = riffChunk('ICCP', Buffer.from('a color profile'));
  const details = [
    riffChunk('EXIF', exif(1)),
    riffChunk('XMP ', secret),
    riffChunk('note', secret),
  ];
  const dirty = Buffer.concat([webpWith(0x2c, [profile], details), secret]);
  assert.deepEqual(clean(dirty), webpWith(0x20, [profile], []));
  assert.deepEqual(clean(read('webp')), read('webp'));
});

test('a WebP keeps its way up, in the form it was written', () => {
  for (const prefix of ['', 'Exif\0\0']) {
    const block = (content: Buffer) =>
      riffChunk('EXIF', Buffer.concat([Buffer.from(prefix, 'latin1'), content]));
    assert.deepEqual(
      clean(webpWith(0x08, [], [block(exif(8))])),
      webpWith(0x08, [], [block(minimalExif(8))])
    );
  }
});

test('a GIF loses its comments and XMP and keeps its animation', () => {
  const gif = read('gif');
  const start = 13 + 3 * 2 ** ((gif[10] & 7) + 1);
  const block = (label: number, ...parts: Buffer[]) =>
    Buffer.concat([
      Buffer.from([0x21, label]),
      ...parts.map((part) => Buffer.concat([Buffer.from([part.length]), part])),
      Buffer.from([0]),
    ]);
  const dirty = Buffer.concat([
    gif.subarray(0, start),
    block(0xfe, secret, secret),
    block(0xff, Buffer.from('XMP DataXMP'), secret),
    gif.subarray(start),
    secret,
  ]);
  assert.ok(gif.includes('NETSCAPE2.0'));
  assert.deepEqual(clean(dirty), gif);
});

test('other formats and files that are not pictures are not touched', () => {
  const heic = Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'latin1');
  for (const bytes of [heic, Buffer.from('<svg/>'), Buffer.from('%PDF-1.7'), Buffer.alloc(0)]) {
    assert.equal(getPictureType(bytes), undefined);
    assert.equal(removePhotoDetails(bytes), undefined);
  }
});

test('damaged files end quickly, without an error, and never with a detail', () => {
  const dirty = [
    Buffer.concat([jpegWith(segment(0xe1, 'Exif\0\0', exif(6)), segment(0xfe, secret)), secret]),
    pngWith(chunk('tEXt', secret), chunk('eXIf', exif(6))),
    webpWith(0x0c, [], [riffChunk('EXIF', exif(6)), riffChunk('XMP ', secret)]),
    read('gif'),
  ];
  // The same numbers each time.
  let seed = 7;
  const random = (below: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % below;
  };
  for (const bytes of dirty) {
    for (let length = 0; length <= bytes.length; length += 1) {
      const cleaned = removePhotoDetails(bytes.subarray(0, length));
      assert.ok(!cleaned || !Buffer.from(cleaned).includes('SECRET-PLACE'));
    }
    for (let round = 0; round < 3000; round += 1) {
      const broken = Buffer.from(bytes);
      for (let hit = 0; hit < 3; hit += 1) broken[random(broken.length)] = random(256);
      const cleaned = removePhotoDetails(broken);
      assert.ok(!cleaned || cleaned.length <= broken.length + 64);
    }
  }
});

test('a detail inside a frame of an animated WebP goes', () => {
  const riff = (type: string, content: Buffer) => {
    const head = Buffer.alloc(8);
    head.write(type, 'latin1');
    head.writeUInt32LE(content.length, 4);
    return Buffer.concat([head, content, Buffer.alloc(content.length % 2)]);
  };
  const picture = read('webp').subarray(12);
  const make = (...inside: Buffer[]) => {
    const body = Buffer.concat([
      Buffer.from('WEBP'),
      riff('VP8X', Buffer.from([2, 0, 0, 0, 23, 0, 0, 15, 0, 0])),
      riff('ANIM', Buffer.alloc(6)),
      riff('ANMF', Buffer.concat([Buffer.alloc(16), ...inside])),
    ]);
    return riff('RIFF', body);
  };
  assert.deepEqual(clean(make(riff('EXIF', secret), picture, riff('XMP ', secret))), make(picture));
});
