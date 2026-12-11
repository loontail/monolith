<script lang="ts">
  // The password of an encrypted archive (a 7z's or a zip's), asked when the archive needs it: its
  // listing, an entry, an extraction, an add, a change inside it or of its password. Masked; the core
  // checks it and, when it is right, keeps it in its memory for that archive while its tab is open
  // (never written to disk, never logged). A wrong one says so and the dialog stays; Cancel or
  // Escape gives none. The field is cleared as it closes.
  import { visibleText } from '@monolith/design-system/visibleText';
  import { Button, Dialog, Field, Input } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { archiveLocks } from '$lib/workspace/archiveLocks.svelte';

  const t = i18n.t;
  const form = $props.id();

  let secret = $state('');
  let ask = $derived(archiveLocks.ask);
  let error = $derived.by(() => {
    if (!ask) return null;
    if (ask.wrong) return t('files.password.wrong');
    if (ask.failed === 'unsupported') return t('files.password.unsupported');
    return ask.failed ? t('files.password.failed') : null;
  });

  // Whatever was typed goes with the question.
  $effect(() => {
    if (!ask) secret = '';
  });

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    void archiveLocks.submit(secret);
  }

  function cancel(): void {
    secret = '';
    archiveLocks.cancel();
  }
</script>

<Dialog
  open={ask !== null}
  title={t('files.password.title', { name: visibleText(ask?.name ?? '') })}
  description={t('files.password.kept')}
  busy={ask?.busy ?? false}
  onclose={cancel}
  data-archive-password
>
  <form id={form} onsubmit={submit} novalidate>
    <Field label={t('files.password.label')} {error}>
      {#snippet children({ id, describedby, invalid })}
        <Input
          bind:value={secret}
          {id}
          type="password"
          autocomplete="off"
          spellcheck={false}
          maxlength={4096}
          {invalid}
          aria-describedby={describedby}
          data-archive-password-field
        />
      {/snippet}
    </Field>
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe disabled={ask?.busy} onclick={cancel}>{t('ui.cancel')}</Button>
    <Button
      type="submit"
      {form}
      variant="primary"
      busy={ask?.busy}
      why={secret ? undefined : t('files.password.waits')}
      hint="Enter"
    >
      {t('files.password.open')}
    </Button>
  {/snippet}
</Dialog>
