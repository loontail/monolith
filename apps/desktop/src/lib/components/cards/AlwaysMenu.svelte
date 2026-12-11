<script lang="ts">
  // "Always allow…": per suggestion of the request its rule (or
  // "Mode", "Folder"), then the scopes the request offered for it, in the runtime's order. A row
  // saves and allows on its pick; saving for everyone in the repository asks once more first.
  import { Button, ConfirmDialog, Menu, MonoText } from '@monolith/design-system';
  import type { AlwaysGroup, AlwaysRow, RowWords } from '$lib/cards/decision';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';

  interface Props {
    groups: readonly AlwaysGroup[];
    disabled?: boolean;
    busy?: boolean;
    onpick: (row: AlwaysRow) => void;
  }

  let { groups, disabled = false, busy = false, onpick }: Props = $props();
  const t = i18n.t;

  /** The row that saves for everyone, while the question about it is open. */
  let asking = $state<AlwaysRow | null>(null);

  const say = (key: MessageKey | string): string => (key.startsWith('card.') ? t(key as MessageKey) : key);

  function words(w: RowWords): string {
    if (w.kind === 'scope') return t(w.key);
    if (w.kind === 'text') return visibleText(w.text);
    return t('card.always.modeRow', { mode: say(w.mode), scope: say(w.scope) });
  }

  function pick(row: AlwaysRow): void {
    if (row.everyone) asking = row;
    else onpick(row);
  }
</script>

<Menu.Root kind="action">
  <Menu.Trigger disabled={disabled || busy}>
    {#snippet child({ props })}
      <Button {...props} variant="quiet" {busy} data-always>{t('card.button.always')}</Button>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content width={POP_WIDTH.lg} side="top" align="start" label={t('card.always.label')}>
    {#each groups as group, g (g)}
      {#if g > 0}<Menu.Divider />{/if}
      <Menu.Label>
        {#if group.kind === 'rule' && group.rule}
          <MonoText text={visibleText(group.rule)} />
        {:else}
          {t(group.kind === 'mode' ? 'card.always.mode' : 'card.always.folder')}
        {/if}
      </Menu.Label>
      {#each group.rows as row (row.optionId + row.scope)}
        <Menu.Item tip={row.file ? t(row.file) : undefined} onselect={() => pick(row)}>
          {words(row.words)}
        </Menu.Item>
      {/each}
    {/each}
  </Menu.Content>
</Menu.Root>

<ConfirmDialog
  open={asking !== null}
  title={t('card.everyone.title')}
  text={t('card.everyone.text')}
  confirm={{ label: t('card.everyone.confirm') }}
  settleMs={700}
  onconfirm={() => {
    const row = asking;
    asking = null;
    if (row) onpick(row);
  }}
  oncancel={() => (asking = null)}
/>
