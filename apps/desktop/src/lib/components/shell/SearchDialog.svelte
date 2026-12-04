<script lang="ts">
  // Search (Ctrl+K, the side bar): one dialog for chats, files, commands and settings, the command
  // bar over the page (under glass the light frost, 16 round, over a light scrim that does not blur:
  // it is on screen for seconds; its rows 10 round 6 px in, theme.css). What it finds it only opens. Where a row brought a tab the keyboard goes into it; Esc and a click
  // outside give the focus back.
  import { Dialog } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import { focusInto } from './focus';
  import SearchList from './SearchList.svelte';

  const t = i18n.t;

  let open = $derived(ui.search.open);
  /** The tab the last pick brought, until the dialog has closed. */
  let opened: string | null = null;

  $effect.pre(() => {
    if (open) opened = null;
  });

  function focusBack(): boolean {
    const tab = opened;
    opened = null;
    if (tab === null) return true;
    focusInto(tab);
    return false;
  }
</script>

<Dialog
  {open}
  title={t('shell.search.title')}
  placement="top"
  size="xl"
  onclose={() => ui.closeSearch()}
  {focusBack}
  data-search
  data-measure="search"
>
  <SearchList onopened={(tab) => (opened = tab)} />
</Dialog>
