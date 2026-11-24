<script lang="ts">
  // Environment variables or headers of a server described by hand (W4-07). A value is masked
  // unless the user says it is no secret, and it is dropped as soon as it was handed over.
  import X from '@lucide/svelte/icons/x';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { AddFlow } from '$lib/library/mcp.svelte';
  import IconButton from '../../../IconButton.svelte';

  let { flow, which }: { flow: AddFlow; which: 'env' | 'headers' } = $props();
  const t = i18n.t;
  const field =
    'h-7 min-w-0 rounded-md border border-border-strong bg-input px-2 text-[12.5px] text-foreground outline-none placeholder:text-faint focus-visible:border-foreground/50';
  let rows = $derived(flow.form[which]);
</script>

<div class="flex flex-col gap-1.5" data-mcp-rows={which}>
  <span class="text-[12px] text-muted-foreground">
    {t(which === 'env' ? 'mcp.add.env' : 'mcp.add.headers')}
  </span>
  {#each rows as row (row.id)}
    <div class="flex items-center gap-2">
      <input
        class="{field} w-40 font-mono"
        placeholder={t('mcp.add.fieldName')}
        aria-label={t('mcp.add.fieldName')}
        spellcheck="false"
        autocomplete="off"
        value={row.name}
        oninput={(e) => flow.setRow(which, row.id, { name: e.currentTarget.value })}
        data-mcp-row-name
      />
      <input
        class="{field} flex-1 font-mono"
        type={row.secret ? 'password' : 'text'}
        placeholder={t('mcp.add.fieldValue')}
        aria-label={t('mcp.add.fieldValue')}
        spellcheck="false"
        autocomplete={row.secret ? 'new-password' : 'off'}
        value={row.value}
        oninput={(e) => flow.setRow(which, row.id, { value: e.currentTarget.value })}
        data-mcp-row-value
      />
      <label class="flex shrink-0 items-center gap-1 text-[12px] text-body">
        <input
          type="checkbox"
          checked={row.secret}
          onchange={(e) => flow.setRow(which, row.id, { secret: e.currentTarget.checked })}
        />
        {t('mcp.add.secret')}
      </label>
      <IconButton
        label={row.name ? t('mcp.add.removeRow', { name: row.name }) : t('mcp.add.removeRowEmpty')}
        onclick={() => flow.removeRow(which, row.id)}
      >
        <X />
      </IconButton>
    </div>
  {/each}
  <div>
    <Button
      variant="outline"
      size="sm"
      class="h-6 px-2 text-[12px]"
      onclick={() => flow.addRow(which)}
      data-mcp-add-row={which}
    >
      {t(which === 'env' ? 'mcp.add.addEnv' : 'mcp.add.addHeader')}
    </Button>
  </div>
</div>
