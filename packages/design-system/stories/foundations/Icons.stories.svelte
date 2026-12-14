<script module lang="ts">
  // Every icon of the app (src/icons): lucide's under their names and our own, at the sizes an icon
  // is drawn at (`ICON_SIZES`), the file-type icons in colour, and the window's caption glyphs. One
  // concept has one icon wherever it shows; nothing else imports lucide.
  import { defineMeta } from '@storybook/svelte-vite';
  import type { Component } from 'svelte';
  import * as icons from '../../src/icons';
  import { ICON_SIZES } from '../../src/icons';
  import Row from '../parts/Row.svelte';
  import Rows from '../parts/Rows.svelte';

  const { Story } = defineMeta({
    title: 'Foundations/Icons',
    // The caption glyphs draw the window's buttons (WindowMin, WindowMax, …).
    parameters: { covers: ['src/icons/CaptionIcon.svelte'] },
  });

  /** The icons that draw by their size alone: every export of the index but the helpers. */
  const ALL = Object.entries(icons)
    .filter(([name, value]) => typeof value === 'function' && !['RawIcon', 'FileTypeIcon'].includes(name))
    .map(([name, value]) => ({ name, Icon: value as Component<{ size?: number; class?: string }> }))
    .sort((a, b) => a.name.localeCompare(b.name));
  /** Ours, where lucide has no equal (src/icons/*.svelte). */
  const OURS = new Set(
    Object.keys(import.meta.glob('../../src/icons/*.svelte')).map(
      (path) => /([^/]+)\.svelte$/.exec(path)?.[1] ?? '',
    ),
  );
  const FILES = [
    'package.json',
    'README.md',
    'main.rs',
    'App.svelte',
    'index.ts',
    'styles.css',
    'Cargo.lock',
    'photo.png',
  ];
  const FOLDERS = ['src', 'docs', 'node_modules', '.github', 'tests'];
</script>

<Story name="All icons" asChild>
  <div class="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-1">
    {#each ALL as { name, Icon } (name)}
      <span class="flex min-w-0 items-center gap-2 rounded-sm px-2 py-1.5 text-label" title={name}>
        <Icon size={16} class="shrink-0" />
        <span class="truncate {OURS.has(name) ? 'font-medium' : 'text-muted'}">{name}</span>
      </span>
    {/each}
  </div>
</Story>

<Story name="Ours" asChild>
  <div class="flex flex-wrap gap-4">
    {#each ALL.filter((i) => OURS.has(i.name)) as { name, Icon } (name)}
      <figure class="grid w-24 justify-items-center gap-2 rounded-md surface-card p-3">
        <Icon size={24} />
        <figcaption class="max-w-full truncate text-caption text-muted">{name}</figcaption>
      </figure>
    {/each}
  </div>
</Story>

<!-- The sizes an icon is drawn at: 16 in rows and controls, 14 in small controls, 12 beside words in
     a button, 10 for the caption glyphs, 20 and up for states and plates. -->
<Story name="Sizes" asChild>
  <Rows>
    {#each ICON_SIZES as size (size)}
      <Row name="{size} px">
        <icons.Search {size} />
        <icons.GitCommitHorizontal {size} />
        <icons.Branch {size} />
        <icons.PanelFiles {size} />
        <icons.Stop {size} />
        <icons.Check {size} />
      </Row>
    {/each}
  </Rows>
</Story>

<!-- Files and folders by their names, in colour, as an editor's icon theme draws them. -->
<Story name="File types" asChild>
  <Rows>
    <Row name="files">
      {#each FILES as name (name)}
        <span class="flex items-center gap-1.5 text-label"><icons.FileTypeIcon {name} /> {name}</span>
      {/each}
    </Row>
    <Row name="folders">
      {#each FOLDERS as name (name)}
        <span class="flex items-center gap-1.5 text-label"><icons.FileTypeIcon {name} folder /> {name}</span>
      {/each}
    </Row>
    <Row name="open">
      {#each FOLDERS as name (name)}
        <span class="flex items-center gap-1.5 text-label">
          <icons.FileTypeIcon {name} folder open />
          {name}
        </span>
      {/each}
    </Row>
  </Rows>
</Story>

<!-- The window's own buttons, as Windows draws its caption glyphs: 10 px, a 1 px line. -->
<Story name="Caption glyphs" asChild>
  <Row name="10 px">
    <icons.WindowMin size={10} />
    <icons.WindowMax size={10} />
    <icons.WindowRestore size={10} />
    <icons.WindowClose size={10} />
  </Row>
</Story>
