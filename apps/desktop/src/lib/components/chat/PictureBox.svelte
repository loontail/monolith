<script lang="ts">
  // Pictures in the media viewer, with what can be done with the one shown: Copy, and where it is a
  // file of the chat's roots (or shows a page of one): open it in a tab, show it in the Files panel
  // (where the panel's tree is of its folder), open it in the default app, show it in Explorer. One
  // whose original the runtime kept (a tool's screenshot, a pasted image) can be saved as a file of the
  // user's choice and shown in Explorer. Each is the user's click. In a narrow viewer the file's
  // actions are one menu.
  import { IconButton, Menu, MediaViewer } from '$lib/components/ui';
  import {
    Copy,
    Download,
    Ellipsis,
    File as FileIcon,
    FolderOpen,
    Locate,
    SquareArrowOutUpRight,
  } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { defaultAppAllows, openWith } from '$lib/workspace/external';
  import { filesPanel, treeShows } from '$lib/workspace/filesPanel.svelte';
  import type { Resolved } from '$lib/workspace/links';
  import { openResolved } from '$lib/workspace/open';
  import { panelContext } from '../shell/panel';
  import { copyPicture, savePicture, type Kept, type Picture } from './pictures';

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

  /**
   * The file of the one shown, whether its default app may open it and whether the Files panel's
   * tree is of its folder; else the original the runtime keeps of a stored one.
   */
  let file = $state.raw<Resolved | null>(null);
  let byDefault = $state(false);
  let inTree = $state(false);
  let kept = $state.raw<Kept | null>(null);
  $effect(() => {
    const now = picture;
    file = null;
    byDefault = false;
    inTree = false;
    kept = null;
    if (!now) return;
    let alive = true;
    const own = async (): Promise<void> => {
      const original = await now.original?.().catch(() => null);
      if (alive) kept = original ?? null;
    };
    void (now.file?.() ?? Promise.resolve(null))
      .catch(() => null)
      .then(async (found) => {
        if (!alive) return;
        if (!found || found.isDir) return own();
        file = found;
        const name = found.target.path.split('/').at(-1) ?? '';
        // The panel shows folders of the chat's roots, never its stored pictures or a picked file.
        const folder = !found.root.isFile && found.root.kind !== 'attachments';
        const context = panelContext();
        const [allowed, shows] = await Promise.all([
          defaultAppAllows(name),
          folder ? treeShows(context.chat, context.projectId, found.root.path) : false,
        ]);
        if (!alive) return;
        byDefault = allowed;
        inTree = shows;
      });
    return () => {
      alive = false;
    };
  });

  /** Leaves the viewer for what the user asked for. */
  function away(then: () => void): void {
    onchange(null);
    then();
  }

  let byKey = $derived(new Map(pictures.map((p) => [p.key, p])));
  /** The file's actions, by the menu's rows. */
  let more = $state(false);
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
    <!-- Drawn while its cell is in view (MediaViewer): asked for again when it comes back. -->
    {@const one = byKey.get(item.key)}
    {#if one}
      {#await one.thumb().catch(() => null) then url}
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
      <span class="contents @max-[480px]/media:hidden">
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
      </span>
      <span class="hidden @max-[480px]/media:contents">
        <Menu.Root kind="action" bind:open={more}>
          <Menu.Trigger>
            {#snippet child({ props })}
              <IconButton {...props} size="sm" label={t('ui.more')} icon={Ellipsis} active={more} steady />
            {/snippet}
          </Menu.Trigger>
          <Menu.Content align="end" offset={6} label={t('ui.more')}>
            <Menu.Item
              icon={FileIcon}
              onselect={() => away(() => openResolved(found, null, { keep: false }))}
            >
              {t('work.openFile')}
            </Menu.Item>
            {#if inTree}
              <Menu.Item icon={Locate} onselect={() => away(() => filesPanel.reveal(found.target))}>
                {t('attachment.showInFiles')}
              </Menu.Item>
            {/if}
            {#if byDefault}
              <Menu.Item
                icon={SquareArrowOutUpRight}
                onselect={() => void openWith(found.root, found.target.path, 'default')}
              >
                {t('attachment.openDefault')}
              </Menu.Item>
            {/if}
            <Menu.Item
              icon={FolderOpen}
              onselect={() => void openWith(found.root, found.target.path, 'explorer')}
            >
              {t('paths.menu.explorer')}
            </Menu.Item>
          </Menu.Content>
        </Menu.Root>
      </span>
    {:else if kept}
      {@const original = kept}
      <IconButton
        size="sm"
        label={t('attachment.saveAs')}
        icon={Download}
        onclick={() => void savePicture(original)}
        data-media-save
      />
      <IconButton
        size="sm"
        label={t('paths.menu.explorer')}
        icon={FolderOpen}
        onclick={() => void openWith(original.root, original.path, 'explorer')}
        data-media-explorer
      />
    {/if}
  {/snippet}
</MediaViewer>
