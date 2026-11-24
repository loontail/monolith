<script lang="ts" module>
  // The editor chunk, asked for once (the first file tab that shows).
  let pane: Promise<typeof import('./EditorPane.svelte')> | null = null;
  const loadPane = () => (pane ??= import('./EditorPane.svelte'));
</script>

<script lang="ts">
  // The `file` tab kind's view (W3-14, one line in layout/tab-kinds.ts). The editor and
  // CodeMirror load in their own chunk the first time a file tab shows, so the main chunk
  // stays small; this wrapper is all the main chunk carries.
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabViewProps } from '../layout/tab-kinds';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;
</script>

{#await loadPane()}
  <p class="p-6 text-[13px] text-faint" role="status">{t('editor.loading')}</p>
{:then mod}
  <mod.default {tab} {visible} />
{:catch}
  <p class="p-6 text-[13px] text-muted-foreground" role="status">{t('editor.failed')}</p>
{/await}
