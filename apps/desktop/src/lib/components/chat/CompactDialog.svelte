<script lang="ts">
  // Compact now… (W3-08; cli-features C4): an optional focus line, then Compact sends exactly
  // `/compact` or `/compact <focus>` as the user's visible message, on that click. The
  // dialog shows what it will send. Cancel sends nothing.
  import FoldVertical from '@lucide/svelte/icons/fold-vertical';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { compactText } from '$lib/chat/lifecycle';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions } from '$lib/stores';

  const t = i18n.t;
  let prompt = $derived(chatActions.compacting);
  let text = $derived(compactText(prompt?.focus ?? ''));

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      void chatActions.confirmCompact();
    }
  }
</script>

<Dialog.Root
  open={prompt !== null}
  onOpenChange={(next) => {
    if (!next) chatActions.cancelCompact();
  }}
>
  <Dialog.Content class="sm:max-w-[480px]" data-compact-dialog>
    {#if prompt}
      <div class="flex items-start gap-3.5">
        <span
          class="grid size-10 shrink-0 place-items-center rounded-xl border border-border-strong bg-hover text-foreground"
        >
          <FoldVertical class="size-[18px]" />
        </span>
        <div class="min-w-0 flex-1">
          <Dialog.Title>{t('lifecycle.compact.title')}</Dialog.Title>
          <Dialog.Description class="mt-2">{t('lifecycle.compact.body')}</Dialog.Description>
        </div>
      </div>
      <label class="mt-1 flex flex-col gap-1.5 text-[12.5px] text-muted-foreground">
        {t('lifecycle.compact.focus')}
        <textarea
          class="min-h-[72px] resize-y rounded-lg border border-border-strong bg-input px-3 py-2 text-[13.5px] leading-5 text-foreground outline-none placeholder:text-faint focus-visible:border-ring"
          placeholder={t('lifecycle.compact.placeholder')}
          maxlength={4000}
          value={prompt.focus}
          oninput={(e) => chatActions.editCompact(e.currentTarget.value)}
          {onkeydown}></textarea>
      </label>
      <p class="text-[12px] leading-4 text-muted-foreground" data-compact-preview>
        {t('lifecycle.compact.sends', { text })}
      </p>
      <Dialog.Footer>
        <Button variant="outline" onclick={() => chatActions.cancelCompact()}>{t('lifecycle.cancel')}</Button>
        <Button onclick={() => void chatActions.confirmCompact()}>{t('lifecycle.compact.confirm')}</Button>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
