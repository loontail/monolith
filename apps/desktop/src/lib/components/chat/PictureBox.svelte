<script lang="ts">
  // Pictures in the media viewer, with what can be done with the one shown: Copy, and where it is a
  // file of the chat's roots (or shows a page of one): open it in a tab, show it in the Files panel,
  // open it in the default app, show it in Explorer. Each is the user's click.
  import { IconButton, MediaViewer } from '$lib/components/ui';
  import {
    Copy,
    File as FileIcon,
    FolderOpen,
    Locate,
    SquareArrowOutUpRight,
  } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { defaultAppAllows, openWith } from '$lib/workspace/external';
  import { filesPanel } from '$lib/workspace/filesPanel.svelte';
  import type { Resolved } from '$lib/workspace/links';
  import { openResolved } from '$lib/workspace/open';
  import { copyPicture, type Picture } from './pictures';

  interface Props {
    pictures: readonly Picture[];
    /** Which one shows; null: none. */
    at: number | null;
    onchange: (at: number | null) => void;
    /** Over the chat's column, or over the window. */
    scope?: 'area' | 'window';
  }

  let { pictures, at, onchange, scope = 'window' }: Props = $props();
  const t = i18n.t;

  let picture = $derived(at === null ? null : (pictures[at] ?? null));
  let src = $state<string | null>(null);
  let gone = $state(false);

  $effect(() => {
    const now = picture;
    src = null;
    gone = false;
    if (!now) return;
    let alive = true;
    void now
      .src()
      .catch(() => null)
      .then((found) => {
        if (!alive) return;
        src = found;
        gone = found === null;
      });
    return () => {
      alive = false;
    };
  });

  /** The file of the one shown, and whether its default app may open it. */
  let file = $state.raw<Resolved | null>(null);
  let byDefault = $state(false);
  $effect(() => {
    const now = picture;
    file = null;
    byDefault = false;
    if (!now?.file) return;
    let alive = true;
    void now
      .file()
      .catch(() => null)
      .then(async (found) => {
        if (!alive || !found || found.isDir) return;
        file = found;
        const name = found.target.path.split('/').at(-1) ?? '';
        const allowed = await defaultAppAllows(name);
        if (alive) byDefault = allowed;
      });
    return () => {
      alive = false;
    };
  });
  /** The Files panel shows folders of the chat's roots, never its stored pictures or a picked file. */
  let inTree = $derived(file !== null && !file.root.isFile && file.root.kind !== 'attachments');

  /** Leaves the viewer for what the user asked for. */
  function away(then: () => void): void {
    onchange(null);
    then();
  }

  /** The strip's small pictures, each asked for once (not state: the promise is what is shown). */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const thumbs = new Map<string, Promise<string | null>>();
  function thumbOf(one: Picture): Promise<string | null> {
    let hit = thumbs.get(one.key);
    if (!hit) {
      hit = one.thumb().catch(() => null);
      thumbs.set(one.key, hit);
    }
    return hit;
  }
  let byKey = $derived(new Map(pictures.map((p) => [p.key, p])));
</script>

<MediaViewer
  open={picture !== null}
  label={t('attachment.viewer')}
  items={pictures}
  at={at ?? 0}
  {src}
  failed={gone ? t('attachment.missing') : undefined}
  {scope}
  onchange={(next) => onchange(next)}
  onclose={() => onchange(null)}
>
  {#snippet thumb(item)}
    {@const one = byKey.get(item.key)}
    {#if one}
      {#await thumbOf(one) then url}
        {#if url}<img src={url} alt="" draggable="false" class="size-full object-cover" />{/if}
      {/await}
    {/if}
  {/snippet}
  {#snippet actions()}
    {#if picture && src}
      {@const shown = picture}
      <IconButton
        size="sm"
        label={t('attachment.copy')}
        icon={Copy}
        onclick={() => void copyPicture(shown)}
        data-media-copy
      />
    {/if}
    {#if file}
      {@const found = file}
      <IconButton
        size="sm"
        label={t('work.openFile')}
        icon={FileIcon}
        onclick={() => away(() => openResolved(found, null, { keep: false }))}
        data-media-open
      />
      {#if inTree}
        <IconButton
          size="sm"
          label={t('attachment.showInFiles')}
          icon={Locate}
          onclick={() => away(() => filesPanel.reveal(found.target))}
          data-media-files
        />
      {/if}
      {#if byDefault}
        <IconButton
          size="sm"
          label={t('attachment.openDefault')}
          icon={SquareArrowOutUpRight}
          onclick={() => void openWith(found.root, found.target.path, 'default')}
          data-media-default
        />
      {/if}
      <IconButton
        size="sm"
        label={t('paths.menu.explorer')}
        icon={FolderOpen}
        onclick={() => void openWith(found.root, found.target.path, 'explorer')}
        data-media-explorer
      />
    {/if}
  {/snippet}
</MediaViewer>
