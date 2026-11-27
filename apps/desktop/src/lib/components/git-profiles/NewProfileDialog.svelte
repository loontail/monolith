<script lang="ts">
  // "New Git profile" (docs/design/redesign/git-profiles.md 2.1): a name, and the author its commits
  // carry, prefilled with the first profile's (or the repository's own, from the commit menu). The
  // new profile is shown, and is Clone's pick when Clone asked for it. Mounted once over the window
  // (shell/dialogs.ts), over Settings and over Clone alike.
  import { Button, CardList, Dialog, Input, SettingRow } from '$lib/components/ui';
  import { gitProfiles } from '$lib/git-profiles';
  import {
    codeWords,
    emailProblem,
    FIELD_WORDS,
    labelProblem,
    LIMITS,
    nameProblem,
    type FieldProblem,
  } from '$lib/git-profiles/model';
  import { i18n } from '$lib/i18n/index.svelte';

  const t = i18n.t;
  const form = $props.id();

  let asked = $derived(gitProfiles.dialog?.kind === 'new' ? gitProfiles.dialog : null);
  /**
   * The last opening. Each one draws the dialog anew, so it lies over a dialog opened before it
   * (Clone); one that closes stays for the end of its motion.
   */
  let opening = $state.raw<typeof asked>(null);
  $effect.pre(() => {
    if (asked) opening = asked;
  });
  let label = $state('');
  let name = $state('');
  let email = $state('');
  let busy = $state(false);
  /** Shown once Create was pressed, or a field was left. */
  let tried = $state(false);
  let refused = $state<{ field: 'label' | 'name' | 'email' | null; text: string } | null>(null);

  $effect(() => {
    if (!asked) return;
    label = '';
    name = asked.name;
    email = asked.email;
    tried = false;
    refused = null;
  });

  const words = (problem: FieldProblem | null): string | null =>
    problem ? t(FIELD_WORDS[problem], { max: LIMITS.label }) : null;

  let problems = $derived({
    label: words(
      labelProblem(
        label,
        gitProfiles.profiles.map((p) => p.label),
      ),
    ),
    name: words(nameProblem(name)),
    email: words(emailProblem(email)),
  });
  let shown = (field: 'label' | 'name' | 'email'): string | null =>
    (refused?.field === field ? refused.text : null) ?? (tried ? problems[field] : null);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    tried = true;
    if (busy || problems.label || problems.name || problems.email) return;
    busy = true;
    const error = await gitProfiles.create(label.trim(), name.trim(), email.trim());
    busy = false;
    if (!error) return;
    const known = codeWords(error.code);
    const field =
      error.code === 'labelTaken' || error.code === 'labelInvalid'
        ? 'label'
        : error.code === 'nameInvalid'
          ? 'name'
          : error.code === 'emailInvalid'
            ? 'email'
            : null;
    refused = { field, text: known ? t(known) : error.message };
  }

  function close(): void {
    if (gitProfiles.dialog?.kind === 'new') gitProfiles.dialog = null;
  }
</script>

{#if opening}
  {#key opening}
    <Dialog open={asked !== null} title={t('gitProfiles.newTitle')} size="sm" {busy} onclose={close}>
      <form id={form} onsubmit={(event) => void submit(event)} novalidate>
        <CardList density="settings">
          <SettingRow
            label={t('gitProfiles.field.profile')}
            detail={shown('label') ?? undefined}
            detailTone="error"
          >
            <Input
              bind:value={label}
              placeholder={t('gitProfiles.field.profileExample')}
              maxlength={LIMITS.label}
              invalid={shown('label') !== null}
              class="w-[250px] shrink"
              oninput={() => (refused = null)}
              data-new-profile="label"
            />
          </SettingRow>
          <SettingRow
            label={t('gitProfiles.field.author')}
            detail={shown('name') ?? undefined}
            detailTone="error"
          >
            <Input
              bind:value={name}
              maxlength={LIMITS.name}
              invalid={shown('name') !== null}
              class="w-[250px] shrink"
              oninput={() => (refused = null)}
              data-new-profile="name"
            />
          </SettingRow>
          <SettingRow
            label={t('gitProfiles.field.email')}
            detail={shown('email') ?? undefined}
            detailTone="error"
          >
            <Input
              bind:value={email}
              type="email"
              maxlength={LIMITS.email}
              spellcheck={false}
              invalid={shown('email') !== null}
              class="w-[250px] shrink"
              oninput={() => (refused = null)}
              data-new-profile="email"
            />
          </SettingRow>
        </CardList>
        {#if refused && refused.field === null}
          <p class="pt-3 text-label text-error" role="alert">{refused.text}</p>
        {/if}
      </form>
      {#snippet actions()}
        <Button variant="ghost" data-safe onclick={close}>{t('ui.cancel')}</Button>
        <Button type="submit" {form} variant="primary" {busy}>{t('gitProfiles.create')}</Button>
      {/snippet}
    </Dialog>
  {/key}
{/if}
