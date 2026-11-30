#!/usr/bin/env node
// DEV ONLY, not part of the gate: makes the emoji an AI account, a browser profile or a project can
// show (the icon editor's Emoji tab) out of Microsoft's Fluent Emoji (MIT), at one pinned commit of
// its repository, and writes what the app ships with them:
//
// - apps/desktop/static/emoji/3d/<id>.webp: the 3D picture, 64 px, for marks of 22 px and more and
//   for the editor's grid; flat/<id>.webp: the Flat drawing, 40 px, for marks of 16 to 20 px. A
//   skin tone is `<id>-<tone>`. The repository's licence beside them (static/emoji/LICENSE), which
//   scripts/third-party.mjs lists under "Files of the UI".
// - apps/desktop/src/lib/emoji/table.json: by group, each emoji's id, name, the words search finds
//   it by and whether it has skin tones. The editor loads it the first time it opens (a chunk of
//   its own: the window's CSP lets no page fetch a file).
// - crates/monolith-core/src/emoji.txt: the ids, one a line, `*` after one with skin tones; the core
//   keeps no other.
//
//   node scripts/vendor-emoji.mjs [--cache <folder>] [--only <n>]
//
// Every file is downloaded from the commit named below and checked against the blob id the
// repository's tree gives it; Unicode's emoji-test.txt (the order of the emoji in their groups) is
// checked against its SHA-256. Downloads stay in the cache (default target/fluent-emoji/, made
// empty for them), so a second run downloads nothing. Nothing downloaded is run: pictures are
// drawn smaller by a headless Edge (playwright-core, as scripts/ui-snapshot.mjs does), SVGs only
// after they were checked to be drawings. `--only <n>` makes the first n of each group (a quick
// look). The result is reviewed and committed; the app never downloads at run time.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'apps', 'desktop', 'static', 'emoji');
const TABLE = join(root, 'apps', 'desktop', 'src', 'lib', 'emoji', 'table.json');
const CORE_LIST = join(root, 'crates', 'monolith-core', 'src', 'emoji.txt');

/** The repository and the commit everything comes from. */
export const REPO = 'microsoft/fluentui-emoji';
export const COMMIT = '1ffb34c752ecf5d402f04cfb4b392c77f57c54bc';
const RAW = `https://raw.${'github'}usercontent.com/${REPO}/${COMMIT}/`;
const TREE = `https://api.${'github'}.com/repos/${REPO}/git/trees/${COMMIT}?recursive=1`;

/** The order of the emoji in their groups: Unicode's test file of the emoji, at a version. */
const ORDER_URL = 'https://unicode.org/Public/emoji/16.0/emoji-test.txt';
const ORDER_SHA256 = '24f0c534e86cf142e2496953e8f0e46a3e702392911eddcd29c6cced85139697';

/** The groups, in the order the editor shows them: the repository's name of each, and ours. */
export const GROUPS = [
  ['Smileys & Emotion', 'smileys'],
  ['People & Body', 'people'],
  ['Animals & Nature', 'animals'],
  ['Food & Drink', 'food'],
  ['Travel & Places', 'travel'],
  ['Activities', 'activities'],
  ['Objects', 'objects'],
  ['Symbols', 'symbols'],
  ['Flags', 'flags'],
];

/** The skin tones: the repository's folder of each, and ours (the end of an id). */
export const TONES = [
  ['Light', 'light'],
  ['Medium-Light', 'medium_light'],
  ['Medium', 'medium'],
  ['Medium-Dark', 'medium_dark'],
  ['Dark', 'dark'],
];

/** The sizes the pictures are drawn at, px, and how much of them WebP keeps. */
const SIZE_3D = 64;
const SIZE_FLAT = 40;
const QUALITY = 0.86;

/**
 * An emoji's id, from the name of its folder: small letters and digits, the rest one `_` (`Waving
 * hand`: `waving_hand`, `Piñata`: `pinata`). Two folders of one id stop the run.
 */
export function emojiId(name) {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_+|_+$/gu, '');
}

/** The words search finds an emoji by besides its name: its keywords without the name's words. */
export function searchWords(name, keywords) {
  const own = new Set(name.toLowerCase().split(/[^\p{L}\p{N}]+/u));
  const words = [];
  for (const keyword of keywords ?? []) {
    const word = keyword.toLowerCase().trim();
    if (word === '' || own.has(word) || words.includes(word) || name.toLowerCase() === word) continue;
    words.push(word);
  }
  return words.join(' ');
}

/** The code points of an emoji as the order file and the metadata both write them, without U+FE0F. */
const points = (text) =>
  text
    .toLowerCase()
    .split(/[\s_-]+/u)
    .filter((cp) => cp !== '' && cp !== 'fe0f')
    .map((cp) => cp.replace(/^0+/u, ''))
    .join(' ');

/** Where each emoji of the order file stands: its code points, without U+FE0F, and its place. */
export function orderOf(text) {
  const place = new Map();
  let n = 0;
  for (const line of text.split('\n')) {
    const match = /^([0-9A-F ]+);\s*(fully-qualified|component)/u.exec(line);
    if (!match) continue;
    const key = points(match[1]);
    if (!place.has(key)) place.set(key, n++);
  }
  return place;
}

/** The licence beside the pictures: what they are, where from, and the repository's text. */
export const licenceFile = (text) =>
  `Fluent Emoji (https://${'github'}.com/${REPO}, commit ${COMMIT}), drawn smaller as WebP.\n\n` +
  `${text.replace(/^ {4}/gmu, '').trim()}\n`;

/** A git blob's id: what the tree names a file by. */
export const blobId = (bytes) =>
  createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/**
 * An SVG that only draws: no script, no handler, no style sheet, no link out, no embedded document
 * or picture (the rule of scripts/vendor-file-icons.mjs).
 */
export function drawingOnly(svg) {
  if (!/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/u.test(svg)) return 'not an SVG';
  if (/<script|<foreignObject|<image|<style|<iframe|<a[\s>]|<!entity|<!doctype/iu.test(svg))
    return 'an element that is not a drawing';
  if (/\son[a-z]+\s*=/iu.test(svg)) return 'an event handler';
  if (/\ssrc\s*=|(?:^|[\s:])href\s*=\s*["'](?!#)/iu.test(svg)) return 'a link';
  if (/url\(\s*['"]?(?!#)/iu.test(svg)) return 'an outside reference';
  return null;
}

/**
 * What the repository's tree has of each emoji: its folder, its metadata file, and its 3D picture
 * and Flat drawing, by tone (`''`: the one without). `tree` is the API's recursive tree.
 */
export function emojiFiles(tree) {
  const blobs = new Map(tree.filter((e) => e.type === 'blob').map((e) => [e.path, e]));
  const folders = new Set();
  for (const path of blobs.keys()) {
    const match = /^assets\/([^/]+)\/metadata\.json$/u.exec(path);
    if (match) folders.add(match[1]);
  }
  const byFolder = new Map();
  for (const e of blobs.values()) {
    const match = /^assets\/([^/]+)\//u.exec(e.path);
    if (!match) continue;
    const list = byFolder.get(match[1]) ?? [];
    list.push(e);
    byFolder.set(match[1], list);
  }
  return [...folders].sort().map((folder) => {
    const own = byFolder.get(folder) ?? [];
    const find = (sub, kind, ext) => {
      const dir = `assets/${folder}${sub ? `/${sub}` : ''}/${kind}/`;
      return own.find(
        (e) => e.path.startsWith(dir) && e.path.endsWith(ext) && !e.path.slice(dir.length).includes('/'),
      );
    };
    const toned = own.some((e) => e.path.startsWith(`assets/${folder}/Default/`));
    const variants = toned ? [['', 'Default'], ...TONES.map(([dir, tone]) => [tone, dir])] : [['', '']];
    return {
      folder,
      metadata: blobs.get(`assets/${folder}/metadata.json`),
      toned,
      variants: variants.map(([tone, sub]) => ({
        tone,
        d3: find(sub, '3D', '.png'),
        flat: find(sub, 'Flat', '.svg'),
      })),
    };
  });
}

// ---- Downloads ----

async function fetchBytes(url, tries = 4) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'emoji-vendoring-script' },
      });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt >= tries) throw new Error(`${url}: ${error.message}`);
      await new Promise((done) => setTimeout(done, 500 * attempt));
    }
  }
}

/** A file of the commit, from the cache or downloaded into it, checked against its blob id. */
async function blob(cache, entry) {
  const at = join(cache, entry.sha);
  if (existsSync(at)) {
    const bytes = readFileSync(at);
    if (blobId(bytes) === entry.sha) return bytes;
  }
  const url = RAW + entry.path.split('/').map(encodeURIComponent).join('/');
  const bytes = await fetchBytes(url);
  if (blobId(bytes) !== entry.sha) throw new Error(`${entry.path} is not the file of ${COMMIT}`);
  writeFileSync(at, bytes);
  return bytes;
}

/** Runs `work` over `items`, `width` at a time. */
async function each(items, width, work) {
  let next = 0;
  let done = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next++;
      await work(items[i], i);
      done++;
      if (done % 500 === 0) console.log(`  ${done} / ${items.length}`);
    }
  };
  await Promise.all(Array.from({ length: width }, run));
}

// ---- Drawing smaller ----

/** Draws pictures smaller in a headless Edge and gives them back as WebP. */
async function painter() {
  const require = createRequire(join(root, 'apps', 'desktop', 'package.json'));
  const { chromium } = require('playwright-core');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage();
  await page.setContent('<!doctype html><title>emoji</title>');
  return {
    /** `items`: `{ data: base64, type, size }`; gives base64 WebP in the same order. */
    async paint(items) {
      return page.evaluate(
        async ({ items, quality }) => {
          const out = [];
          for (const { data, type, size } of items) {
            const image = new Image();
            image.src = `data:${type};base64,${data}`;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            // A large picture is halved until it is at most twice as large: each step sharp.
            let source = image;
            let side = image.naturalWidth || size;
            while (type !== 'image/svg+xml' && side / 2 >= size * 2) {
              const half = document.createElement('canvas');
              half.width = half.height = Math.round(side / 2);
              const hctx = half.getContext('2d');
              hctx.imageSmoothingQuality = 'high';
              hctx.drawImage(source, 0, 0, half.width, half.height);
              source = half;
              side = half.width;
            }
            ctx.drawImage(source, 0, 0, size, size);
            out.push(canvas.toDataURL('image/webp', quality).split(',')[1]);
          }
          return out;
        },
        { items, quality: QUALITY },
      );
    },
    close: () => browser.close(),
  };
}

// ---- The run ----

function option(argv, name) {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 ? argv[at + 1] : undefined;
}

async function main(argv) {
  const cache = resolve(option(argv, 'cache') ?? join(root, 'target', 'fluent-emoji'));
  const only = Number(option(argv, 'only') ?? Infinity);
  mkdirSync(cache, { recursive: true });

  console.log(`emoji: the tree of ${REPO} at ${COMMIT}`);
  const treeFile = join(cache, `tree-${COMMIT}.json`);
  const tree = existsSync(treeFile)
    ? JSON.parse(readFileSync(treeFile, 'utf8'))
    : JSON.parse((await fetchBytes(TREE)).toString('utf8'));
  if (tree.truncated) throw new Error('the tree came cut short');
  writeFileSync(treeFile, JSON.stringify(tree));
  const files = emojiFiles(tree.tree);

  const orderFile = join(cache, 'emoji-test.txt');
  const orderBytes = existsSync(orderFile) ? readFileSync(orderFile) : await fetchBytes(ORDER_URL);
  const orderSum = createHash('sha256').update(orderBytes).digest('hex');
  if (orderSum !== ORDER_SHA256) throw new Error(`emoji-test.txt is not the one of 16.0 (${orderSum})`);
  writeFileSync(orderFile, orderBytes);
  const order = orderOf(orderBytes.toString('utf8'));

  console.log(`emoji: ${files.length} metadata files`);
  const metas = new Array(files.length);
  await each(files, 16, async (file, i) => {
    metas[i] = JSON.parse((await blob(cache, file.metadata)).toString('utf8'));
  });

  // Each emoji with its id, its group and its place in it.
  const groupOf = new Map(GROUPS.map(([name], i) => [name, i]));
  const emoji = files.map((file, i) => {
    const meta = metas[i];
    const group = groupOf.get(meta.group);
    if (group === undefined) throw new Error(`${file.folder}: a group there is not, ${meta.group}`);
    const name = (meta.cldr ?? meta.tts ?? file.folder).trim();
    return {
      file,
      id: emojiId(file.folder),
      name,
      words: searchWords(name, meta.keywords),
      group,
      place: order.get(points(meta.unicode ?? '')) ?? Number.MAX_SAFE_INTEGER,
      toned: file.toned,
    };
  });
  const ids = new Map();
  for (const e of emoji) {
    if (!/^[a-z0-9_]{1,64}$/u.test(e.id)) throw new Error(`${e.file.folder}: no id (${e.id})`);
    if (ids.has(e.id)) throw new Error(`${e.file.folder} and ${ids.get(e.id)} are both ${e.id}`);
    ids.set(e.id, e.file.folder);
    for (const v of e.file.variants)
      if (!v.d3 || !v.flat) throw new Error(`${e.file.folder} ${v.tone || 'default'}: a picture is missing`);
  }
  emoji.sort((a, b) => a.group - b.group || a.place - b.place || a.name.localeCompare(b.name));
  const kept = GROUPS.flatMap((_, g) => emoji.filter((e) => e.group === g).slice(0, only));

  // The pictures.
  const work = kept.flatMap((e) =>
    e.file.variants.flatMap((v) => {
      const id = v.tone ? `${e.id}-${v.tone}` : e.id;
      return [
        {
          entry: v.d3,
          out: join(OUT, '3d', `${id}.webp`),
          type: 'image/png',
          size: SIZE_3D,
        },
        {
          entry: v.flat,
          out: join(OUT, 'flat', `${id}.webp`),
          type: 'image/svg+xml',
          size: SIZE_FLAT,
        },
      ];
    }),
  );
  console.log(`emoji: ${work.length} pictures of ${kept.length} emoji`);
  for (const dir of ['3d', 'flat']) {
    rmSync(join(OUT, dir), { recursive: true, force: true });
    mkdirSync(join(OUT, dir), { recursive: true });
  }
  const paint = await painter();
  try {
    const BATCH = 40;
    for (let at = 0; at < work.length; at += BATCH) {
      const batch = work.slice(at, at + BATCH);
      const sources = await Promise.all(batch.map((w) => blob(cache, w.entry)));
      sources.forEach((bytes, i) => {
        if (batch[i].type !== 'image/svg+xml') return;
        const wrong = drawingOnly(bytes.toString('utf8'));
        if (wrong) throw new Error(`${batch[i].entry.path}: ${wrong}`);
      });
      const painted = await paint.paint(
        batch.map((w, i) => ({
          data: sources[i].toString('base64'),
          type: w.type,
          size: w.size,
        })),
      );
      painted.forEach((data, i) => writeFileSync(batch[i].out, Buffer.from(data, 'base64')));
      if ((at / BATCH) % 25 === 0) console.log(`  ${Math.min(at + BATCH, work.length)} / ${work.length}`);
    }
  } finally {
    await paint.close();
  }

  // The licence, the table and the core's list.
  const licence = tree.tree.find((e) => e.path === 'LICENSE');
  if (!licence) throw new Error('the repository has no LICENSE');
  const licenceText = (await blob(cache, licence)).toString('utf8');
  if (!/MIT License/u.test(licenceText)) throw new Error('the repository is not under MIT any more');
  writeFileSync(join(OUT, 'LICENSE'), licenceFile(licenceText));

  const table = {
    source: `${REPO}@${COMMIT}`,
    groups: GROUPS.map(([, id], g) => ({
      id,
      emoji: kept
        .filter((e) => e.group === g)
        .map((e) => (e.toned ? [e.id, e.name, e.words, 1] : [e.id, e.name, e.words])),
    })),
  };
  mkdirSync(dirname(TABLE), { recursive: true });
  writeFileSync(TABLE, `${JSON.stringify(table)}\n`);
  writeFileSync(CORE_LIST, `${kept.map((e) => (e.toned ? `${e.id}*` : e.id)).join('\n')}\n`);

  const size = (dir) =>
    readdirSync(join(OUT, dir)).reduce((sum, f) => sum + readFileSync(join(OUT, dir, f)).length, 0);
  const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;
  console.log(
    `emoji: ${kept.length} emoji (${kept.filter((e) => e.toned).length} with skin tones); 3D ${mb(size('3d'))}, ` +
      `Flat ${mb(size('flat'))}, table ${Math.round(readFileSync(TABLE).length / 1024)} KB`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (error) => {
      console.error(`emoji: ${error.message}`);
      process.exitCode = 1;
    },
  );
}
