<script lang="ts">
  // A refused address or call while the page stays (docs/design/redesign/browser.md 2.6): the sentence
  // of its code, and for an AI vendor's site the way to the system browser, through the link dialog.
  import { errorKey } from '$lib/browser/model';
  import type { Page, PageError } from '$lib/browser/store.svelte';
  import { Button, Strip } from '$lib/components/ui';
  import { Ban } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser, links } from '$lib/stores';

  let { page, note }: { page: Page; note: PageError } = $props();
  const t = i18n.t;

  let system = $derived(note.code === 'blockedVendor' && note.address ? note.address : null);
</script>

<Strip
  icon={Ban}
  tone="muted"
  onclose={() => browser.dismissNote(page.id)}
  data-browser-note={note.code ?? 'failed'}
  data-measure="browser-strip"
>
  <span>{t(errorKey(note.code))}</span>
  {#snippet actions()}
    {#if system}
      <Button size="strip" onclick={() => system && links.request(system, { pane: false })}>
        {t('browser.page.system')}
      </Button>
    {/if}
  {/snippet}
</Strip>
