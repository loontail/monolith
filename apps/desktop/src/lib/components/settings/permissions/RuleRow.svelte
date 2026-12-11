<script lang="ts">
  // One permission rule: what it allows, asks about or denies, whose it is, and
  // the X that takes it out of its file, on the user's own click. A removed rule stays where it stood,
  // with Undo. Its tooltip is the rule as written and its file, a line each: a line break of the rule's
  // own shows as a token.
  import { tick } from 'svelte';
  import { Button, IconButton, SettingRow, Tip } from '@monolith/design-system';
  import { X } from '@monolith/design-system/icons';
  import { visibleLine } from '@monolith/design-system/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { describeRule } from '$lib/permissions/describe';
  import type { RuleItem } from '$lib/permissions/model';
  import { rules } from '$lib/stores';
  import { refusalText } from '$lib/tools/file';

  let { item }: { item: RuleItem } = $props();

  const t = i18n.t;
  let row = $derived(item.row);
  let words = $derived(describeRule(row.raw));
  let scope = $derived(
    row.scope.kind === 'managed'
      ? t('permissions.organization')
      : row.scope.kind === 'user'
        ? t('tools.scope.all')
        : visibleLine(row.scope.label),
  );
  let gone = $derived(item.gone !== null);
  let host = $state<HTMLElement>();

  /**
   * Runs a click's change. Its control is another one then: the focus stays in the row with it, unless
   * the user went on in the window meanwhile (a question over it is part of the change).
   */
  async function run(change: () => Promise<void>): Promise<void> {
    const had = host?.contains(document.activeElement) ?? false;
    const page = host?.closest('[data-settings]');
    const acted = new AbortController();
    for (const act of ['keydown', 'pointerdown'])
      window.addEventListener(
        act,
        (e) => {
          if (e.target instanceof Node && page?.contains(e.target)) acted.abort();
        },
        { capture: true, signal: acted.signal },
      );
    await change();
    await tick();
    if (had && !acted.signal.aborted && !host?.contains(document.activeElement))
      host?.querySelector<HTMLElement>('button')?.focus();
    acted.abort();
  }
</script>

<!-- As high with Undo as with the X (a setting's row of 40 holds either), so that nothing moves. -->
<div
  bind:this={host}
  class="grid"
  data-rule={row.raw}
  data-rule-state={gone ? 'removed' : row.inEffect ? 'set' : 'unused'}
>
  <SettingRow
    label={words}
    tip={`${visibleLine(row.raw)}\n${visibleLine(row.place)}`}
    mono
    tone={gone || !row.inEffect ? 'faint' : 'fg'}
    struck={gone}
    detail={item.failed ? refusalText(t, row, item.failed) : undefined}
    detailTone="error"
    value={gone ? undefined : scope}
    data-measure="rule-row"
  >
    {#if gone}
      <span class="shrink-0 text-muted" role="status">{t('permissions.removed')}</span>
      <Button
        variant="ghost"
        size="sm"
        busy={item.busy}
        aria-label={t('permissions.undoOf', { rule: words })}
        onclick={(event) => void run(() => rules.undo(item.key, event))}
      >
        {t('permissions.undo')}
      </Button>
    {:else}
      {#if !row.inEffect}
        <Tip text={t('permissions.notUsed.why')}>
          {#snippet children({ props })}
            <span {...props} class="shrink-0 text-muted">{t('permissions.notUsed')}</span>
          {/snippet}
        </Tip>
      {/if}
      <IconButton
        icon={X}
        iconSize={16}
        label={t('permissions.remove', { rule: words })}
        busy={item.busy}
        why={row.locked ? t('tools.locked') : undefined}
        onclick={(event) => void run(() => rules.remove(item.key, event))}
      />
    {/if}
  </SettingRow>
</div>
