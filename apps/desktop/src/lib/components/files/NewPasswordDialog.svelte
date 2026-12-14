<script lang="ts">
  // A new password for an archive, typed twice in Monolith's own dialog: Compress with a password (a
  // zip or a 7z, each with the name the new archive gets), or an archive's password set or changed.
  // Both fields are masked; the two must match. A 7z can encrypt its names too (on at first for a new
  // one). The password goes to the core with the call that writes the archive and is never kept here:
  // the fields are cleared as the dialog closes. Cancel or Escape gives none.
  import { visibleText } from '@monolith/design-system/visibleText';
  import { Button, Checkbox, Dialog, Field, Input, RadioGroup } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { NewLock } from '$lib/ipc/bindings';

  /** The formats that hold a password. */
  type LockFormat = 'zip' | 'sevenZ';

  interface Props {
    open: boolean;
    title: string;
    /** The formats to choose from with the names the archive gets (Compress); else `format`'s. */
    formats?: readonly { format: LockFormat; name: string }[];
    /** The archive's own format (its password set or changed). */
    format?: LockFormat;
    /** Whether a 7z's names are encrypted at first. */
    names?: boolean;
    confirm: string;
    onsubmit: (lock: NewLock, format: LockFormat) => void;
    oncancel: () => void;
  }

  let { open, title, formats, format, names = true, confirm, onsubmit, oncancel }: Props = $props();
  const t = i18n.t;
  const form = $props.id();

  let chosen = $state<LockFormat>('zip');
  let secret = $state('');
  let again = $state('');
  let hidden = $state(true);
  let differ = $state(false);

  // Each opening starts afresh; whatever was typed goes with the dialog.
  $effect(() => {
    if (open) {
      chosen = formats?.[0]?.format ?? format ?? 'zip';
      hidden = names;
    } else {
      secret = '';
      again = '';
      differ = false;
    }
  });

  let items = $derived(
    (formats ?? []).map((f) => ({
      value: f.format,
      label: visibleText(f.name),
      detail: f.format === 'zip' ? t('files.lock.zip') : t('files.lock.sevenZ'),
    })),
  );

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (!secret) return;
    if (secret !== again) {
      differ = true;
      return;
    }
    const lock: NewLock = { password: secret, names: chosen === 'sevenZ' && hidden };
    secret = '';
    again = '';
    onsubmit(lock, chosen);
  }

  function cancel(): void {
    secret = '';
    again = '';
    oncancel();
  }
</script>

<Dialog {open} {title} description={t('files.lock.note')} onclose={cancel} data-new-password>
  <form id={form} class="grid gap-3" onsubmit={submit} novalidate>
    {#if items.length > 0}
      <RadioGroup
        label={t('files.lock.format')}
        {items}
        value={chosen}
        onchange={(v) => (chosen = v)}
        data-new-password-format
      />
    {/if}
    <Field label={t('files.lock.password')}>
      {#snippet children({ id, describedby, invalid })}
        <Input
          bind:value={secret}
          {id}
          type="password"
          autocomplete="new-password"
          spellcheck={false}
          maxlength={4096}
          {invalid}
          aria-describedby={describedby}
          oninput={() => (differ = false)}
          data-new-password-field
        />
      {/snippet}
    </Field>
    <Field label={t('files.lock.again')} error={differ ? t('files.lock.differ') : null}>
      {#snippet children({ id, describedby, invalid })}
        <Input
          bind:value={again}
          {id}
          type="password"
          autocomplete="new-password"
          spellcheck={false}
          maxlength={4096}
          {invalid}
          aria-describedby={describedby}
          oninput={() => (differ = false)}
          data-new-password-again
        />
      {/snippet}
    </Field>
    {#if chosen === 'sevenZ'}
      <Checkbox size="sm" checked={hidden} onchange={(on) => (hidden = on)} data-new-password-names>
        <span class="grid">
          <span>{t('files.lock.names')}</span>
          <span class="text-label text-muted">{t('files.lock.namesHint')}</span>
        </span>
      </Checkbox>
    {/if}
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={cancel}>{t('ui.cancel')}</Button>
    <Button
      type="submit"
      {form}
      variant="primary"
      why={secret && again ? undefined : t('files.lock.waits')}
      hint="Enter"
    >
      {confirm}
    </Button>
  {/snippet}
</Dialog>
