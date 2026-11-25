<script lang="ts">
  // The code actions at the cursor (Ctrl+., W4-10), preferred and quick fixes first. Picking
  // one shows its edit as a preview (nothing writes before Apply) or runs its command, whose
  // edits come back to the same preview.
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { lspUi } from '$lib/workspace/lsp/ui.svelte';

  const t = i18n.t;
  let pending = $derived(lspUi.actions);
  // Follows the pending pick; the menu closes it itself (Esc, a click outside).
  let open = $derived(pending !== null);
  let anchor = $derived({
    getBoundingClientRect: () => new DOMRect(pending?.at.x ?? 0, pending?.at.y ?? 0, 0, 0),
  });
</script>

<DropdownMenu.Root
  bind:open
  onOpenChange={(next) => {
    if (!next && lspUi.actions) lspUi.choose(null);
  }}
>
  <DropdownMenu.Content customAnchor={anchor} align="start" class="max-w-[440px] min-w-56" data-lsp-actions>
    <DropdownMenu.Group>
      <DropdownMenu.GroupHeading class="text-caption text-faint">
        {t('intel.actions.label')}
      </DropdownMenu.GroupHeading>
      {#each pending?.items ?? [] as action, i (i)}
        <DropdownMenu.Item
          disabled={!!action.disabled}
          title={action.disabled?.reason ?? action.kind ?? ''}
          onSelect={() => lspUi.choose(action)}
        >
          <span class="truncate">{action.title}</span>
          {#if action.isPreferred}
            <span class="ml-auto text-caption text-faint">{t('intel.actions.preferred')}</span>
          {/if}
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Group>
  </DropdownMenu.Content>
</DropdownMenu.Root>
