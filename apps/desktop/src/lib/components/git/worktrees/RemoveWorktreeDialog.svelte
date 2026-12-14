<script lang="ts">
  // "Remove worktree": its folder under the title, the checks in a card, run when the dialog opens and
  // again on the click. What would lose work refuses, with the files; what could not be checked needs
  // the user's tick, and Remove says so while it waits; the branch stays.
  import {
    Button,
    CardList,
    Checkbox,
    CutText,
    Dialog,
    ErrorState,
    LoadingState,
  } from '@monolith/design-system';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { checkText } from '$lib/components/worktrees/text';
  import { i18n } from '$lib/i18n/index.svelte';
  import { worktrees } from '$lib/stores';
  import type { RemovalPrompt } from '$lib/stores/worktrees.svelte';
  import { orderedChecks } from '$lib/worktrees/model';

  const t = i18n.t;

  let now = $derived(worktrees.removal);
  /** It stays for the end of the dialog's motion. */
  let prompt = $state.raw<RemovalPrompt | null>(null);
  $effect.pre(() => {
    if (now) prompt = now;
  });
  let check = $derived(prompt?.check ?? null);
  let rows = $derived(check ? orderedChecks(check.checks) : []);
  let refused = $derived(check !== null && !check.canRemove);
  let loses = $derived(rows.some((r) => r.state === 'blocks' || r.state === 'warns'));
  let path = $derived(check?.path ?? (prompt && 'path' in prompt.target ? prompt.target.path : ''));
  let name = $derived(check?.branch ?? path.split(/[\\/]/u).findLast(Boolean) ?? '');

  /** Every check that could not be run is ticked, or Remove waits for that. */
  let unticked = $derived(
    check !== null && check.needsConfirm.some((id) => !(prompt?.confirmed.includes(id) ?? false)),
  );

  const close = () => worktrees.cancelRemoval();
</script>

<Dialog
  open={now !== null}
  title={t('worktree.remove.title', { name: visibleText(name) })}
  description={path === '' ? undefined : visibleText(path)}
  size="sm"
  kind="alert"
  initialFocus="safe"
  busy={prompt?.busy === true && check !== null}
  onclose={close}
>
  <div class="contents" data-worktree-remove>
    {#if !check && prompt?.busy}
      <LoadingState scale="row" text={t('worktree.remove.checking')} />
    {:else if !check}
      <ErrorState scale="row" text={visibleText(prompt?.error?.message ?? '')} />
    {:else}
      {#if refused}<p class="text-attention">{t('worktree.remove.refused')}</p>{/if}
      <CardList>
        {#each rows as row (row.id)}
          <div
            class={['grid gap-1 px-card-in py-card-y text-row', row.state === 'ok' && 'text-muted']}
            data-worktree-check={row.id}
            data-state={row.state}
          >
            {#if row.state === 'unknown'}
              <Checkbox
                size="sm"
                checked={prompt?.confirmed.includes(row.id) ?? false}
                onchange={() => worktrees.toggleConfirm(row.id)}
              >
                {checkText(row, check.worktree?.base ?? '', t)}
              </Checkbox>
            {:else}
              <span class="wrap-anywhere">{checkText(row, check.worktree?.base ?? '', t)}</span>
            {/if}
            {#each row.items as item (item)}
              <CutText text={visibleText(item)} at="start" tip class="mono text-muted select-text" />
            {/each}
            {#if row.count > row.items.length && row.items.length > 0}
              <span class="text-faint">
                {t('worktree.remove.more', { count: row.count - row.items.length })}
              </span>
            {/if}
          </div>
        {/each}
      </CardList>
      {#if check.branch !== null}
        <p class="text-label text-muted">
          {t('worktree.remove.branchStays', { branch: visibleText(check.branch) })}
        </p>
      {/if}
      {#if prompt?.error}
        <p class="text-error" role="alert">
          {t('worktree.remove.error', { message: visibleText(prompt.error.message) })}
        </p>
      {/if}
    {/if}
  </div>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={close}>{t('ui.cancel')}</Button>
    <Button
      variant={loses ? 'softDanger' : 'primary'}
      busy={prompt?.busy === true && check !== null}
      disabled={!worktrees.canRemove()}
      why={!refused && unticked && !prompt?.busy ? t('worktree.remove.tick') : undefined}
      onclick={() => void worktrees.confirmRemove()}
    >
      {t('worktree.remove.confirm')}
    </Button>
  {/snippet}
</Dialog>
