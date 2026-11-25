<script lang="ts">
  // What is wrong with the app and affects the user's work (stores/problems): an amber icon in the
  // title bar, shown only when there is something to say, with what can be done about it. The rest
  // is in Settings, About. SH-3 draws a strip in its place.
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { problems } from '$lib/stores';
  import IconButton from './IconButton.svelte';
  import { openLogs } from './settings/calls';

  const t = i18n.t;
  let items = $derived(problems.of('strip'));
</script>

{#if items.length > 0}
  <Popover.Root>
    <Popover.Trigger>
      {#snippet child({ props })}
        <IconButton
          {...props}
          label={t('warnings.label', { count: items.length })}
          class="text-attention hover:text-attention aria-expanded:text-attention"
        >
          <TriangleAlert />
        </IconButton>
      {/snippet}
    </Popover.Trigger>
    <Popover.Content align="end" class="w-[360px]">
      <h2 class="px-3.5 pt-3 pb-1 text-base font-semibold text-fg">{t('warnings.title')}</h2>
      <ul class="p-1.5 pt-0">
        {#each items as item (item.id)}
          <li class="flex gap-2.5 rounded-sm px-2 py-2">
            <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-attention" />
            <div class="min-w-0 flex-1">
              <p class="text-base leading-5 text-nav select-text">{t(item.text, item.params)}</p>
              {#if item.action === 'logs'}
                <Button variant="outline" size="sm" class="mt-2" onclick={() => void openLogs()}>
                  {t('warnings.openLogs')}
                </Button>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    </Popover.Content>
  </Popover.Root>
{/if}
