<script lang="ts">
  // "Edit author" of a Git profile: the name and the e-mail its commits carry, the label over each
  // field so that a long e-mail fits, and under the title where they are written. Saving writes them
  // into every repository of the profile; what could not be written is said on the page.
  import { Button, Dialog, Field, Input } from '@monolith/design-system';
  import { gitProfiles } from '$lib/git-profiles';
  import type { GitProfileView } from '$lib/git-profiles/contract';
  import {
    emailProblem,
    FIELD_WORDS,
    LIMITS,
    nameProblem,
    refusalText,
    type FieldProblem,
  } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    open: boolean;
    profile: GitProfileView;
    onclose: () => void;
  }

  let { open, profile, onclose }: Props = $props();
  const t = i18n.t;
  const form = $props.id();

  let name = $state('');
  let email = $state('');
  let busy = $state(false);
  /** Shown once Save was pressed. */
  let tried = $state(false);
  let refused = $state<string | null>(null);

  // Each opening starts from the profile as it is.
  $effect(() => {
    if (!open) return;
    name = profile.authorName;
    email = profile.authorEmail;
    tried = false;
    refused = null;
  });

  const words = (problem: FieldProblem | null): string | null => (problem ? t(FIELD_WORDS[problem]) : null);
  let nameWrong = $derived(tried ? words(nameProblem(name)) : null);
  let emailWrong = $derived(tried ? words(emailProblem(email)) : null);
  let written = $derived(
    profile.usedBy === 0
      ? t('gitProfiles.author.writtenNone')
      : profile.usedBy === 1
        ? t('gitProfiles.author.writtenOne')
        : t('gitProfiles.author.writtenMany', { count: profile.usedBy }),
  );

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    tried = true;
    if (busy || nameProblem(name) || emailProblem(email)) return;
    const patch = {
      ...(name.trim() !== profile.authorName ? { authorName: name.trim() } : {}),
      ...(email.trim() !== profile.authorEmail ? { authorEmail: email.trim() } : {}),
    };
    if (Object.keys(patch).length === 0) return onclose();
    busy = true;
    const error = await gitProfiles.update(profile.id, patch);
    busy = false;
    if (error) refused = refusalText(t, error);
    else onclose();
  }
</script>

<Dialog
  {open}
  title={t('gitProfiles.author.title', { label: profile.label })}
  description={written}
  {busy}
  onclose={() => onclose()}
  data-author-dialog
>
  <form id={form} class="grid gap-3" onsubmit={(event) => void submit(event)} novalidate>
    <Field label={t('gitProfiles.name')} error={nameWrong}>
      {#snippet children({ id, describedby, invalid })}
        <Input
          bind:value={name}
          {id}
          {invalid}
          maxlength={LIMITS.name}
          aria-describedby={describedby}
          oninput={() => (refused = null)}
          data-author-field="name"
        />
      {/snippet}
    </Field>
    <Field label={t('gitProfiles.email')} error={emailWrong}>
      {#snippet children({ id, describedby, invalid })}
        <Input
          bind:value={email}
          {id}
          {invalid}
          type="email"
          maxlength={LIMITS.email}
          spellcheck={false}
          aria-describedby={describedby}
          oninput={() => (refused = null)}
          data-author-field="email"
        />
      {/snippet}
    </Field>
    {#if refused}<p class="text-label text-error" role="alert">{refused}</p>{/if}
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={() => onclose()}>{t('ui.cancel')}</Button>
    <Button type="submit" {form} variant="primary" hint="Enter" {busy}>{t('gitProfiles.author.save')}</Button>
  {/snippet}
</Dialog>
