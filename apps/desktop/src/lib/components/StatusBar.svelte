<script lang="ts">
  // The status bar (W3-11; brief 8.2; docs/design/attention.md): one slim bar along the bottom
  // of the window, 22 px, on the window's own black, in quiet grey. The app's health on the
  // left (accounts with their limits and sign-in, running work), the active tab's own items
  // and then the policy badge and the CLI version on the right, all from slots
  // (./statusbar/slots.ts). ui-v2 R6 removed the old four-place bar; this one shows each fact
  // once, and only what has something to say.
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Slot } from '$lib/slots';
  import { STATUSBAR_CONTEXT, STATUSBAR_END, STATUSBAR_START } from './statusbar/slots';

  let {
    start = STATUSBAR_START,
    context = STATUSBAR_CONTEXT,
    end = STATUSBAR_END,
  }: { start?: Slot; context?: Slot; end?: Slot } = $props();
  const t = i18n.t;
</script>

<footer
  data-status-bar
  aria-label={t('attention.bar.label')}
  class="flex h-[var(--statusbar-h)] shrink-0 items-center gap-2 border-t border-border bg-background px-1.5 text-[11.5px] leading-none text-muted-foreground select-none"
>
  <div class="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
    {#each start as item (item.id)}
      <item.component />
    {/each}
  </div>
  <div class="flex shrink-0 items-center gap-0.5">
    {#each context as item (item.id)}
      <item.component />
    {/each}
    {#each end as item (item.id)}
      <item.component />
    {/each}
  </div>
</footer>
