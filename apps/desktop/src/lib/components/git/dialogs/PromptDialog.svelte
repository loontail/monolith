<script lang="ts">
  // What SSH asks for an operation the user started (docs/design/redesign/plan.md R7a): an SSH key's
  // passphrase or a security key's PIN, or whether to trust a host it does not know. The answer goes to
  // SSH and nowhere else; Cancel is "no".
  import { Button, Dialog, Field, Input, MonoText } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitOps } from '$lib/git';
  import type { Prompt } from '$lib/git/ops.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  let { prompt, open }: { prompt: Prompt; open: boolean } = $props();
  const t = i18n.t;
  const form = $props.id();
  /** How long the button that trusts a host must be on screen, ms. */
  const SETTLE = 700;

  let secret = $state('');
  let kind = $derived(prompt.prompt);
  let key = $derived(kind.kind === 'hostKey' ? null : visibleText(kind.key ?? ''));

  function send(answer: string | null) {
    void gitOps.answerPrompt(prompt.id, answer);
    secret = '';
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    send(secret);
  }
</script>

{#if kind.kind === 'hostKey'}
  {@const host = visibleText(kind.host)}
  <Dialog
    {open}
    title={t('git.prompt.host', { host })}
    kind="alert"
    initialFocus="safe"
    settleMs={SETTLE}
    onclose={() => send(null)}
  >
    <p class="text-muted">{t('git.prompt.hostText', { host })}</p>
    {#if kind.key}<MonoText text={visibleText(kind.key)} />{/if}
    {#snippet actions(gate)}
      <Button variant="ghost" data-safe onclick={() => send(null)}>{t('ui.cancel')}</Button>
      <Button
        variant="primary"
        disabled={!gate.armed}
        onclick={(e: MouseEvent) => {
          if (gate.takes(e)) send('yes');
        }}
      >
        {t('git.prompt.connect')}
      </Button>
    {/snippet}
  </Dialog>
{:else}
  {@const pin = kind.kind === 'pin'}
  <Dialog
    {open}
    title={key
      ? t(pin ? 'git.prompt.pinOf' : 'git.prompt.passphraseOf', { key })
      : t(pin ? 'git.prompt.pin' : 'git.prompt.passphrase')}
    size="sm"
    onclose={() => send(null)}
  >
    <form id={form} onsubmit={submit}>
      <Field label={t(pin ? 'git.prompt.pinLabel' : 'git.prompt.passphraseLabel')}>
        {#snippet children({ id, describedby })}
          <Input
            bind:value={secret}
            {id}
            type="password"
            autocomplete="off"
            maxlength={4096}
            aria-describedby={describedby}
            data-git-prompt
          />
        {/snippet}
      </Field>
    </form>
    {#snippet actions()}
      <Button variant="ghost" data-safe onclick={() => send(null)}>{t('ui.cancel')}</Button>
      <Button type="submit" {form} variant="primary">{t('git.prompt.continue')}</Button>
    {/snippet}
  </Dialog>
{/if}
