// The emoji's vendoring script, without the network: ids, search words, Unicode's order, the
// repository's files of an emoji and its tones, the check of a download and of an SVG.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blobId, drawingOnly, emojiFiles, emojiId, orderOf, searchWords, TONES } from './vendor-emoji.mjs';

test('an id is the folder in small letters and digits, the rest one underscore', () => {
  assert.equal(emojiId('Waving hand'), 'waving_hand');
  assert.equal(emojiId('Piñata'), 'pinata');
  assert.equal(emojiId('Flag: Pirate'), 'flag_pirate');
  assert.equal(emojiId('Keycap hashtag'), 'keycap_hashtag');
  assert.equal(emojiId('  -A- '), 'a');
});

test('the words of an emoji are its keywords without the words of its name', () => {
  assert.equal(searchWords('waving hand', ['hand', 'wave', 'waving', 'Wave']), 'wave');
  assert.equal(searchWords('fox', ['face', 'fox']), 'face');
  assert.equal(searchWords('fox', undefined), '');
});

test('the order is the test file’s, fully qualified and components, without U+FE0F', () => {
  const text = [
    '# group: Smileys & Emotion',
    '1F600                                                  ; fully-qualified     # 😀 E1.0 grinning face',
    '263A FE0F                                              ; fully-qualified     # ☺️ E0.6 smiling face',
    '263A                                                   ; unqualified         # ☺ E0.6 smiling face',
    '1F3FB                                                  ; component           # 🏻 E1.0 light skin tone',
  ].join('\n');
  const order = orderOf(text);
  assert.deepEqual(
    [...order],
    [
      ['1f600', 0],
      ['263a', 1],
      ['1f3fb', 2],
    ],
  );
});

test('a download is the commit’s file: its blob id', () => {
  assert.equal(blobId(Buffer.from('hello\n')), 'ce013625030ba8dba906f756967f9e9ca394464a');
});

test('an SVG is taken when it only draws', () => {
  assert.equal(drawingOnly('<svg viewBox="0 0 32 32"><path d="M0 0h1"/><use href="#a"/></svg>'), null);
  assert.equal(drawingOnly('<?xml version="1.0"?>\n<svg><path/></svg>'), null);
  assert.ok(drawingOnly('<svg><script>x()</script></svg>'));
  assert.ok(drawingOnly('<svg><image href="https://x"/></svg>'));
  assert.ok(drawingOnly('<svg onload="x()"></svg>'));
  assert.ok(drawingOnly('<html></html>'));
});

test('an emoji’s files: its metadata, and its 3D picture and Flat drawing in each tone it has', () => {
  const blob = (path) => ({ type: 'blob', path, sha: path });
  const tree = [
    blob('assets/Fox/metadata.json'),
    blob('assets/Fox/3D/fox_3d.png'),
    blob('assets/Fox/Flat/fox_flat.svg'),
    blob('assets/Fox/Color/fox_color.svg'),
    blob('assets/Waving hand/metadata.json'),
    ...['Default', ...TONES.map(([dir]) => dir)].flatMap((dir) => [
      blob(`assets/Waving hand/${dir}/3D/waving_hand_3d_${dir.toLowerCase()}.png`),
      blob(`assets/Waving hand/${dir}/Flat/waving_hand_flat_${dir.toLowerCase()}.svg`),
    ]),
    blob('README.md'),
  ];
  const [fox, hand] = emojiFiles(tree);
  assert.equal(fox.folder, 'Fox');
  assert.equal(fox.toned, false);
  assert.deepEqual(
    fox.variants.map((v) => [v.tone, v.d3.path, v.flat.path]),
    [['', 'assets/Fox/3D/fox_3d.png', 'assets/Fox/Flat/fox_flat.svg']],
  );
  assert.equal(hand.toned, true);
  assert.deepEqual(
    hand.variants.map((v) => v.tone),
    ['', 'light', 'medium_light', 'medium', 'medium_dark', 'dark'],
  );
  assert.equal(hand.variants[0].d3.path, 'assets/Waving hand/Default/3D/waving_hand_3d_default.png');
});
