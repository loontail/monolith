<script module lang="ts">
  // MediaViewer: media over the dimmed app, or over one area of it (`scope="area"`), one picture at
  // a time fitted to its room. The wheel, the buttons and the keys zoom (+, -, 0 fits, 1 its own
  // size); a double click goes between the fit and its own size, a drag moves a zoomed one. With
  // several, the arrows, the keys and the strip under it go through them. Esc, the close mark and a
  // click beside the picture close it (a button here opens it again). While its address is found a
  // spinner stands; one that cannot be shown says so.
  import { defineMeta } from '@storybook/svelte-vite';
  import MediaViewer from '../../../src/MediaViewer.svelte';
  import type { MediaViewerItem } from '../../../src/types';
  import MediaDemo from './MediaDemo.svelte';

  /** A picture drawn here: a window's page, `w` by `h`, in `tint`. */
  function page(w: number, h: number, tint: string): string {
    const bar = Math.round(w * 0.28);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
      `<rect width="${w}" height="${h}" fill="#f8f9fa"/><rect width="${bar}" height="${h}" fill="${tint}"/>` +
      `<rect x="${bar + 32}" y="36" width="${w * 0.5}" height="14" rx="7" fill="#48515a"/>` +
      `<rect x="${bar + 32}" y="70" width="${w * 0.4}" height="10" rx="5" fill="#adb6bf"/>` +
      `<rect x="${bar + 32}" y="96" width="${w * 0.45}" height="10" rx="5" fill="#adb6bf"/>` +
      `<rect x="${bar + 32}" y="140" width="${w * 0.55}" height="${h * 0.4}" rx="8" fill="#ffffff" stroke="#d0d6db"/></svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
  }
  /** A small icon of 16 cells: zoomed far, its pixels stay square. */
  const ICON = `data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 4 4" shape-rendering="crispEdges">' +
      '<rect width="4" height="4" fill="#2f6fd0"/><rect x="1" y="1" width="2" height="2" fill="#f2c94c"/>' +
      '<rect width="1" height="1" fill="#c7454f"/><rect x="3" y="3" width="1" height="1" fill="#108178"/></svg>',
  )}`;

  const ITEMS: readonly MediaViewerItem[] = [
    { key: 'shot', label: 'Screenshot 2026-12-11 at 10.42.png' },
    { key: 'wide', label: 'The whole dashboard, wide.png' },
    { key: 'tall', label: 'A long page.png' },
    { key: 'icon', label: 'favicon.png' },
    ...Array.from({ length: 14 }, (_, i) => ({ key: `more-${i}`, label: `Attachment ${i + 1}.png` })),
  ];
  const TINTS = ['#e2e6e9', '#d6e4f5', '#f5e3d6', '#dcefd9', '#eadcf5'];
  const PICTURES: Readonly<Record<string, string>> = {
    shot: page(480, 300, '#e2e6e9'),
    wide: page(2400, 900, '#d6e4f5'),
    tall: page(420, 1400, '#f5e3d6'),
    icon: ICON,
    ...Object.fromEntries(
      ITEMS.slice(4).map((item, i) => [item.key, page(640, 400, TINTS[i % TINTS.length] ?? '#e2e6e9')]),
    ),
  };
  const ONE = ITEMS.slice(0, 1);

  const { Story } = defineMeta({
    title: 'Kit/Data & identity/MediaViewer',
    component: MediaViewer,
    parameters: { frame: 'bare' },
  });
</script>

<!-- Several: the counter, the arrows and the strip; the caller's actions beside the close mark. -->
<Story name="Several" asChild>
  <MediaDemo items={ITEMS} pictures={PICTURES} />
</Story>

<!-- One alone: no counter, no arrows, no strip. -->
<Story name="One" asChild>
  <MediaDemo items={ONE} pictures={PICTURES} label="Image of the message" />
</Story>

<Story name="Wide and tall" asChild>
  <MediaDemo items={ITEMS} pictures={PICTURES} start={1} />
</Story>

<!-- A small picture, fitted: drawn at its own size, never blown up. -->
<Story name="Small picture" asChild>
  <MediaDemo items={ITEMS} pictures={PICTURES} start={3} />
</Story>

<!-- Its address is still being found: a spinner. -->
<Story name="Loading" asChild>
  <MediaDemo items={ITEMS} pictures={PICTURES} src={null} />
</Story>

<!-- It cannot be shown: the caller's reason, or the viewer's own when the picture does not load. -->
<Story name="Failed" asChild>
  <MediaDemo items={ITEMS} pictures={PICTURES} failed="The file was moved or deleted" />
</Story>

<Story name="Does not load" asChild>
  <MediaDemo items={ONE} pictures={PICTURES} src="data:image/png;base64,AAAA" />
</Story>

<!-- A name longer than its plate; no actions of the caller's. -->
<Story name="Long name" asChild>
  <MediaDemo
    items={[
      {
        key: 'shot',
        label: 'A screenshot of the settings page with every section open and the long list of accounts.png',
      },
      ...ITEMS.slice(1, 3),
    ]}
    pictures={PICTURES}
    withActions={false}
  />
</Story>

<!-- Over one area (a chat's column): the room it has. -->
<Story name="Over an area" asChild>
  <div class="p-4">
    <div class="relative h-[560px] w-[680px] overflow-hidden rounded-md surface-sheet">
      <p class="p-4 text-label text-muted">A chat's column</p>
      <MediaDemo items={ITEMS} pictures={PICTURES} scope="area" />
    </div>
  </div>
</Story>

<!-- A narrow area: the caller's actions fold. -->
<Story name="Over a narrow area" asChild>
  <div class="p-4">
    <div class="relative h-[560px] w-[340px] overflow-hidden rounded-md surface-sheet">
      <p class="p-4 text-label text-muted">A narrow column</p>
      <MediaDemo items={ITEMS} pictures={PICTURES} scope="area" />
    </div>
  </div>
</Story>
