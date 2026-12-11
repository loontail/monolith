<script lang="ts">
  // Tests only: the Log as the Context panel draws it (ContextView), its filter's band over its
  // page, inside the tooltip provider the window has.
  import { Tooltip } from '@monolith/design-system';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import LogFilter from './LogFilter.svelte';
  import LogPage, { type LogFilter as Shown } from './LogPage.svelte';

  let { session, scroller }: { session: LiveSession; scroller: HTMLElement | null } = $props();
  let filter = $state<Shown>('all');
</script>

<Tooltip.Provider>
  <LogFilter bind:value={filter} />
  <LogPage {session} {scroller} {filter} />
</Tooltip.Provider>
