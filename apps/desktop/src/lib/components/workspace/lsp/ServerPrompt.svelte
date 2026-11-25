<script lang="ts">
  // The first-open prompt (W4-12): "Install the Rust language server (rust-analyzer, MIT OR
  // Apache-2.0, 17 MB)?" with Download and use, Use installed, Not now and Never for <language>.
  // W3-14 shows it when the first file of a language without a server opens
  // (lspPrompts.fileOpened); it is presentational: the buttons hand their click event to
  // `onAnswer`, and nothing downloads until "Download and use".
  import Package from '@lucide/svelte/icons/package';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import X from '@lucide/svelte/icons/x';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { languageName } from '$lib/lsp/languages';
  import { licenceNotice } from '$lib/lsp/model';
  import type { LspPrompt, PromptAnswer } from '$lib/lsp/port';
  import { promptTitle, type UserEvent } from '$lib/lsp/store.svelte';

  let {
    prompt,
    busy = false,
    onAnswer,
    onDismiss,
  }: {
    prompt: LspPrompt;
    busy?: boolean;
    onAnswer: (answer: PromptAnswer, event: UserEvent, installedPath: string | null) => void;
    onDismiss: () => void;
  } = $props();

  const t = i18n.t;
  let server = $derived(prompt.server);
  let language = $derived(languageName(prompt.language));
  let found = $derived(prompt.found[0] ?? null);
  let notice = $derived(server ? licenceNotice(t, server) : null);
</script>

{#if server}
  <div
    role="dialog"
    aria-modal="false"
    aria-labelledby="lsp-prompt-title"
    class="pointer-events-auto rounded-md border border-line-strong surface-card p-3.5 text-base text-nav shadow-pop"
    data-lsp-prompt={prompt.language}
  >
    <div class="flex items-start gap-3">
      <span
        class="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-hover text-muted"
        aria-hidden="true"
      >
        <Package class="size-4" />
      </span>
      <div class="min-w-0 flex-1">
        <p class="text-label text-faint">{t('lsp.prompt.label')}</p>
        <p id="lsp-prompt-title" class="mt-0.5 text-base leading-5 font-medium text-fg">
          {promptTitle(t, prompt)}
        </p>
        <p class="mt-1 text-caption leading-5 text-muted">
          {t('lsp.prompt.from', { source: server.sourceLabel })}
        </p>
        {#if notice}
          <p
            class="mt-2 flex items-start gap-2 rounded-md border border-attention-fill/35 bg-attention-fill/8 px-2.5 py-1.5 text-caption leading-5"
            data-lsp-notice
          >
            <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-attention" />
            <span>{notice}</span>
          </p>
        {/if}
        {#if found}
          <p class="mt-1.5 text-caption leading-5 text-muted">{t('lsp.prompt.found')}</p>
          <p
            class="truncate text-left font-mono text-caption text-muted select-text [direction:rtl]"
            title={found.path}
          >
            <bdi>{found.path}</bdi>
          </p>
        {/if}
      </div>
      <button
        type="button"
        class="grid size-6 shrink-0 place-items-center rounded-sm text-muted hover:bg-hover hover:text-fg"
        aria-label={t('lsp.prompt.close')}
        onclick={onDismiss}
      >
        <X class="size-3.5" />
      </button>
    </div>
    <div class="mt-3 flex flex-wrap items-center gap-1.5 pl-10">
      <Button size="sm" disabled={busy} onclick={(e) => onAnswer('download', e, null)}>
        {t('lsp.prompt.download')}
      </Button>
      {#if found}
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onclick={(e) => onAnswer('useInstalled', e, found.path)}
        >
          {t('lsp.prompt.useInstalled')}
        </Button>
      {/if}
      <Button size="sm" variant="ghost" disabled={busy} onclick={(e) => onAnswer('notNow', e, null)}>
        {t('lsp.prompt.notNow')}
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onclick={(e) => onAnswer('never', e, null)}>
        {t('lsp.prompt.never', { language })}
      </Button>
    </div>
  </div>
{/if}
