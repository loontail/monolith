<script lang="ts">
  // A tag at a commit: with a message it is an annotated one. Create waits for a name; Enter in the
  // name presses it.
  import { visibleText } from '@monolith/design-system/visibleText';
  import { Button, Dialog, Field, Input, Textarea } from '@monolith/design-system';
  import { validName } from '$lib/git/names';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    open: boolean;
    repo: RepoState;
    commit: string;
    onclose: () => void;
  }

  let { open, repo, commit, onclose }: Props = $props();
  const t = i18n.t;
  const form = $props.id();

  let name = $state('');
  let message = $state('');
  let error = $derived.by(() => {
    const text = name.trim();
    if (text === '') return null;
    if (!validName(text)) return t('git.dialog.badName');
    return repo.refs?.tags.some((tag) => tag.name === text) ? t('git.dialog.takenTag') : null;
  });
  let valid = $derived(name.trim() !== '' && error === null);
  /** Where the tag goes: opened from the + of the refs it is the selected commit or HEAD, not the row
   *  right-clicked, so the dialog says which. */
  let at = $derived.by(() => {
    const hash = commit.slice(0, 7);
    const subject = repo.graph.commits[repo.graph.indexOf(commit)]?.subject;
    return subject
      ? t('git.dialog.tagAt', { hash, subject: visibleText(subject) })
      : t('git.dialog.tagAtHash', { hash });
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!valid) return;
    onclose();
    void repo.act({
      op: 'tagCreate',
      name: name.trim(),
      commit,
      message: message.trim() === '' ? null : message.trim(),
    });
  }
</script>

<Dialog {open} title={t('git.dialog.tag')} description={at} {onclose}>
  <form id={form} class="grid gap-3.5" onsubmit={submit}>
    <Field label={t('git.dialog.name')} {error}>
      {#snippet children({ id, describedby, invalid })}
        <Input bind:value={name} {id} {invalid} maxlength={255} aria-describedby={describedby} />
      {/snippet}
    </Field>
    <Field label={t('git.dialog.tagMessage')}>
      {#snippet children({ id })}
        <Textarea bind:value={message} {id} maxHeight={160} placeholder={t('git.dialog.optional')} />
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
      why={name.trim() === '' ? t('git.dialog.typeName') : undefined}
    >
      {t('git.dialog.create')}
    </Button>
  {/snippet}
</Dialog>
