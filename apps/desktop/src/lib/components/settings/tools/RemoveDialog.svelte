<script lang="ts">
  // Remove of a row (context-tools.md 2.7): one question, Cancel first. A plugin may keep its data; a
  // skill goes to the Recycle Bin; a hook only loses its entry; Claude Code removes a server or a
  // plugin with its own command. What Claude Code refused is said in the question.
  import { Checkbox, ConfirmDialog } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { tools } from '$lib/stores';
  import { failureText } from '$lib/tools/errors';
  import { removalScope, rowName } from '$lib/tools/model';

  const t = i18n.t;
  let flow = $derived(tools.remove);
</script>

{#if flow}
  {@const name = rowName(flow.row, t)}
  <ConfirmDialog
    open
    title={t('tools.remove.title', { name })}
    text={t('tools.remove.from', { scope: removalScope(flow.row, t) })}
    confirm={{ label: t('tools.menu.remove'), danger: true, busy: flow.busy }}
    settleMs={700}
    onconfirm={(event) => void tools.confirmRemove(event)}
    oncancel={() => tools.closeRemove()}
  >
    {#if flow.row.group === 'plugin'}
      <Checkbox checked={flow.keepData} onchange={(on) => (flow.keepData = on)} disabled={flow.busy}>
        {t('tools.remove.keepData')}
      </Checkbox>
    {/if}
    {#if flow.error}
      <p class="text-error wrap-anywhere" role="alert" data-tools-remove-error>
        {failureText(t, flow.row, flow.error)}
      </p>
    {/if}
  </ConfirmDialog>
{/if}
