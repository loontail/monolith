<script lang="ts">
  // One question with two answers. The focus starts on Cancel where the action is dangerous or has
  // to settle, else on the action.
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
  const id = $props.id();
</script>

<Dialog
  {open}
  {title}
  {settleMs}
  kind="alert"
  size="sm"
  initialFocus={confirm.danger || settleMs ? 'safe' : 'primary'}
  busy={confirm.busy}
  onclose={oncancel}
  aria-describedby={text ? id : undefined}
  {...rest}
>
  {#if text}<p {id} class="text-muted">{text}</p>{/if}
  {@render children?.()}
  {#snippet actions(gate)}
    <Button variant="ghost" data-safe disabled={confirm.busy} onclick={oncancel}>
      {cancelLabel ?? t('ui.cancel')}
    </Button>
    <Button
      variant={confirm.danger ? 'danger' : 'primary'}
      class="max-w-full min-w-0 shrink"
      busy={confirm.busy}
      why={confirm.why}
      disabled={!gate.armed}
      onclick={(e: MouseEvent) => {
        if (gate.takes(e)) onconfirm(e);
      }}
    >
      <span class="min-w-0 truncate" use:fullText>{confirm.label}</span>
    </Button>
  {/snippet}
</Dialog>
