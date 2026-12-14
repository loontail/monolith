<script lang="ts">
  // A server's request for input: its title, its message as plain
  // text, its form in the server's order, Submit and Decline. In address mode the address stands in
  // full and Open hands it to the link dialog (never opened directly): the card is answered only once
  // the user opened it there, and stays open on Cancel; the transcript then waits for the server to
  // confirm. A form this build cannot show in full offers only Decline. What is typed into the form
  // goes to the server alone: it is in no event, log or record.
  import { untrack } from 'svelte';
  import { Button, DecisionBox, DecisionFrame } from '@monolith/design-system';
  import { serverName } from '$lib/cards/decision';
  import { answerFor, elicitationPayload, optionGroups } from '$lib/cards/model';
  import { formModel, initialValues, toFormValues, validate } from '$lib/cards/schemaForm';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import { keymap, links, sessions } from '$lib/stores';
  import type { CardProps } from './frame';
  import KeyedButton from './KeyedButton.svelte';
  import SchemaForm from './SchemaForm.svelte';
  import VisibleText from './VisibleText.svelte';

  let { entry, gate, context, before, after }: CardProps = $props();
  const t = i18n.t;

  let request = $derived(entry.request);
  let e = $derived(elicitationPayload(request));
  let form = $derived(formModel(request.form, e.propertyOrder));
  const draft = untrack(() =>
    sessions.cards.draft(entry.request, () =>
      initialValues(formModel(entry.request.form, elicitationPayload(entry.request).propertyOrder).fields),
    ),
  );
  let views = $derived(optionGroups(request));
  let submit = $derived(
    views.main.find((v) => v.option.kind === 'allowOnce' || v.option.kind === 'custom') ?? null,
  );
  let decline = $derived(views.main.find((v) => v.option.kind === 'deny') ?? null);
  let url = $derived(e.mode === 'url' ? e.url : null);
  /** Part of the form cannot be shown: only Decline. */
  let partial = $derived(e.mode !== 'url' && !form.supported);
  let errors = $derived(validate(form.fields, draft.values));
  let showErrors = $state(false);
  let sending = $derived(entry.status === 'sending');
  let pressed = $state<'submit' | 'decline' | null>(null);
  $effect(() => {
    if (!sending) pressed = null;
  });
  let caps = $derived(keymap.caps('card.allow'));
  let title = $derived(
    visibleText(e.displayTitle ?? t('card.title.elicitation', { server: serverName(request) })),
  );

  async function send(): Promise<void> {
    if (!submit || partial || entry.status !== 'open') return;
    if (url) {
      // The address opens only through the link dialog, after the user's own click there; that
      // click answers the card (it may have left the dock by then: nothing of it is read again).
      const requestId = request.id;
      const accept = answerFor(submit, null, '');
      links.request(url, { then: () => void sessions.answer(requestId, accept) });
      return;
    }
    if (Object.keys(errors).length > 0) {
      showErrors = true;
      return;
    }
    pressed = 'submit';
    const ok = await sessions.answer(
      request.id,
      answerFor(submit, toFormValues(form.fields, draft.values), ''),
    );
    if (!ok) pressed = null;
  }

  async function refuseNow(): Promise<void> {
    if (!decline || entry.status !== 'open') return;
    pressed = 'decline';
    const ok = await sessions.answer(request.id, answerFor(decline, null, ''));
    if (!ok) pressed = null;
  }

  export function allow(): boolean {
    if (!submit || partial || sending) return false;
    void send();
    return true;
  }

  export function refuse(): boolean {
    if (!decline || sending) return false;
    void refuseNow();
    return true;
  }

  const id = $props.id();
</script>

<DecisionFrame
  {title}
  {context}
  {before}
  {after}
  role="group"
  tabindex={-1}
  class="min-h-0"
  aria-describedby={id}
  data-decision="elicitation"
  data-measure="decision"
>
  <div {id} class="grid gap-3">
    {#if e.message}
      <p class="wrap-anywhere whitespace-pre-wrap select-text"><VisibleText text={e.message} /></p>
    {/if}
    {#if e.description}
      <p class="text-label wrap-anywhere text-muted select-text"><VisibleText text={e.description} /></p>
    {/if}
    {#if url}
      <DecisionBox data-card-box><VisibleText text={url} /></DecisionBox>
    {:else if form.fields.length > 0}
      <SchemaForm fields={form.fields} values={draft.values} {errors} {showErrors} disabled={sending} />
    {/if}
    {#if partial}
      <p class="text-label text-muted">{t('card.elicitation.partial')}</p>
    {/if}
  </div>

  {#snippet actions()}
    {#if submit && !partial}
      <KeyedButton
        label={t(url ? 'card.elicitation.open' : 'card.elicitation.submit')}
        variant="primary"
        keys={caps}
        disabled={gate.shut || (sending && pressed !== 'submit')}
        busy={pressed === 'submit'}
        onclick={(ev: MouseEvent) => {
          if (gate.takes(ev)) void send();
        }}
        data-card-allow
      />
    {/if}
    <span class="flex-1"></span>
    {#if decline}
      <Button
        variant="ghost"
        disabled={gate.shut || (sending && pressed !== 'decline')}
        busy={pressed === 'decline'}
        onclick={(ev: MouseEvent) => {
          if (gate.takes(ev)) refuse();
        }}
        data-card-deny
      >
        {t('card.elicitation.decline')}
      </Button>
    {/if}
    {#if entry.error}
      <p class="basis-full text-label text-error select-text" role="alert" data-card-error>
        {t('card.error', { message: entry.error.message })}
      </p>
    {/if}
  {/snippet}
</DecisionFrame>
