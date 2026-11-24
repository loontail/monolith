<script lang="ts">
  // The one-time Fable confirmation (roadmap L18, ux-audit P0-5, amendments CLN-23): in
  // Monolith chats (`claude -p`) Claude Code bills a Fable request that needs usage credits
  // without asking, so the first Fable pick of a chat, and of a home draft, says so in plain
  // words. It is information: "Use" continues the user's pick (a model change only), "Keep"
  // changes nothing. It sends no message, answers no CLI dialog, and never offers to buy or
  // turn on usage credits (amendments 3.4). It names no account (C5).
  import CircleDollarSign from '@lucide/svelte/icons/circle-dollar-sign';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';

  let {
    model,
    draft = false,
    onConfirm,
    onCancel,
  }: {
    /** The Fable model's name ("Fable 5.2"). */
    model: string;
    /** The home composer's draft (no chat exists yet). */
    draft?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
  } = $props();
  const t = i18n.t;

  let keep: HTMLButtonElement | null = $state(null);
  // The safe choice has the focus; Esc keeps the current model.
  $effect(() => {
    keep?.focus();
  });

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  }
</script>

<div
  class="mb-2 flex items-start gap-3 rounded-xl border border-state-attention/40 bg-card px-3.5 py-3"
  role="group"
  aria-labelledby="fable-confirm-title"
  aria-describedby="fable-confirm-body"
  data-fable-confirm
>
  <CircleDollarSign class="mt-0.5 size-4 shrink-0 text-state-attention" aria-hidden="true" />
  <div class="min-w-0 flex-1">
    <p id="fable-confirm-title" class="text-[13.5px] leading-5 font-medium text-foreground">
      {draft ? t('composer.fable.titleDraft', { model }) : t('composer.fable.title', { model })}
    </p>
    <p id="fable-confirm-body" class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
      {t('composer.fable.body')}
    </p>
    <div class="mt-2.5 flex flex-wrap gap-2">
      <Button size="sm" onclick={onConfirm} {onkeydown} data-fable-use>
        {t('composer.fable.use', { model })}
      </Button>
      <Button size="sm" variant="outline" bind:ref={keep} onclick={onCancel} {onkeydown} data-fable-keep>
        {t('composer.fable.keep')}
      </Button>
    </div>
  </div>
</div>
