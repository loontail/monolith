<script lang="ts">
  // Search (shell.md 2.9; Ctrl+K, the side bar): one dialog for chats, files, commands and settings.
  // What it finds it only opens.
  import { Dialog } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import SearchList from './SearchList.svelte';

  const t = i18n.t;

  let open = $derived(ui.search.open);
</script>

<Dialog
  {open}
  title={t('shell.search.title')}
  placement="top"
  size="xl"
  onclose={() => ui.closeSearch()}
  data-search
  data-measure="search"
>
  <SearchList />
</Dialog>
