<script lang="ts">
  // One question with two answers: what it asks in the title, why under it, what goes in a card. The
  // focus starts on Cancel where the action loses something or has to settle, else on the action,
  // which Enter then presses. The answer that loses something is red on a soft red ground.
  import { i18n } from '$lib/i18n/index.svelte';
  import Button from './Button.svelte';
  import Dialog from './Dialog.svelte';
  import { fullText } from './text';
  import type { ConfirmDialogProps } from './types';

  let {
    open = $bindable(false),
    title,
    text,
    confirm,
    cancelLabel,
    settleMs,
    onconfirm,
    oncancel,
    children,
    ...rest
  }: ConfirmDialogProps = $props();

  const t = i18n.t;
  let safe = $derived(confirm.danger === true || (settleMs ?? 0) > 0);
</script>

<Dialog
  {open}
  {title}
  description={text}
  {settleMs}
  kind="alert"
  size="sm"
  initialFocus={safe ? 'safe' : 'primary'}
  busy={confirm.busy}
  onclose={oncancel}
  {...rest}
>
  {@render children?.()}
  {#snippet actions(gate)}
    <Button variant="ghost" data-safe disabled={confirm.busy} onclick={oncancel}>
      {cancelLabel ?? t('ui.cancel')}
    </Button>
    <Button
      variant={confirm.danger ? 'softDanger' : 'primary'}
      class="max-w-full min-w-0 shrink"
      busy={confirm.busy}
      why={confirm.why}
      hint={safe ? undefined : 'Enter'}
      disabled={!gate.armed}
      onclick={(e: MouseEvent) => {
        if (gate.takes(e)) onconfirm(e);
      }}
    >
      <span class="min-w-0 truncate" use:fullText>{confirm.label}</span>
    </Button>
  {/snippet}
</Dialog>
