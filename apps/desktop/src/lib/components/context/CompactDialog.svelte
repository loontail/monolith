<script lang="ts">
  // "Compact now" (context-tools.md 2.5): an optional focus, then Compact sends exactly `/compact`
  // or `/compact <focus>` as the user's own message, on that click. Cancel sends nothing.
  import { Button, Dialog, Field, Textarea } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions } from '$lib/stores';

  const t = i18n.t;
  /** The focus grows from 3 lines to about 8, then scrolls in itself: the dialog stays whole. */
  const FOCUS_MAX = 180;
  let prompt = $derived(chatActions.compacting);

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void chatActions.confirmCompact();
    }
  }
</script>

<Dialog
  open={prompt !== null}
  title={t('ctx.compact.title')}
  size="sm"
  onclose={() => chatActions.cancelCompact()}
  data-compact-dialog
>
  <Field label={t('ctx.compact.focus')}>
    {#snippet children({ id, describedby })}
      <Textarea
        {id}
        aria-describedby={describedby}
        rows={3}
        maxHeight={FOCUS_MAX}
        maxlength={4000}
        value={prompt?.focus ?? ''}
        oninput={(e: Event & { currentTarget: HTMLTextAreaElement }) =>
          chatActions.editCompact(e.currentTarget.value)}
        {onkeydown}
        data-compact-focus
      />
    {/snippet}
  </Field>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={() => chatActions.cancelCompact()}>{t('ctx.cancel')}</Button>
    <Button
      variant="primary"
      hint="Ctrl Enter"
      onclick={() => void chatActions.confirmCompact()}
      data-compact-confirm
    >
      {t('ctx.compact.confirm')}
    </Button>
  {/snippet}
</Dialog>
