<script lang="ts">
  // A dialog of one field: a new name, an address, a message. While the field is empty or says what
  // it said, the action waits and its tooltip says for what; Enter presses it.
  import { Button, Dialog, Field, Input } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { untrack } from 'svelte';

  interface Props {
    open: boolean;
    title: string;
    label: string;
    value: string;
    /** What is wrong with it. */
    problem?: (text: string) => string | null;
    action: string;
    /** What the action waits for while the field is empty or unchanged: "Type a new name". */
    waits: string;
    onsubmit: (text: string) => void;
    onclose: () => void;
  }

  let { open, title, label, value, problem, action, waits, onsubmit, onclose }: Props = $props();
  const t = i18n.t;
  const form = $props.id();

  let text = $state(untrack(() => value));
  // What it was called is no mistake: it only leaves the action waiting.
  let same = $derived(text.trim() === value);
  let error = $derived(text.trim() === '' || same ? null : (problem?.(text.trim()) ?? null));
  let valid = $derived(text.trim() !== '' && error === null && !same);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (valid) onsubmit(text.trim());
  }
</script>

<Dialog {open} {title} {onclose}>
  <form id={form} onsubmit={submit}>
    <Field {label} {error}>
      {#snippet children({ id, describedby, invalid })}
        <Input bind:value={text} {id} {invalid} maxlength={2048} aria-describedby={describedby} />
      {/snippet}
    </Field>
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={onclose}>{t('ui.cancel')}</Button>
    <Button
      type="submit"
      {form}
      variant="primary"
      hint="Enter"
      disabled={!valid}
      why={valid || error !== null ? undefined : waits}
    >
      {action}
    </Button>
  {/snippet}
</Dialog>
