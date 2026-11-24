<script lang="ts">
  // Removes an MCP server (W4-07; D5): shows `claude mcp logout` (when it is ticked) and `claude
  // mcp remove` before the click that runs them. A failed sign-out stops there; removing without
  // it is another plan and another click.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { safeFocus } from '$lib/gate.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { errorKey, sentence, stateKey } from '$lib/library/mcpModel';
  import { app, library } from '$lib/stores';
  import PlanView from './PlanView.svelte';
  import ScopePicker from './ScopePicker.svelte';

  const t = i18n.t;
  const mcp = library.mcp;
  let flow = $derived(mcp.remove);
  let cancel: HTMLElement | null = $state(null);
  let project = $derived((flow?.projectId && app.project(flow.projectId)?.name) || '');
  let title = $derived.by(() => {
    if (!flow) return '';
    if (flow.phase === 'ownSetup') return t('library.own.title');
    if (flow.phase === 'done') return t('library.done');
    if (flow.phase === 'failed') return t('library.failed');
    return flow.phase === 'form' ? t('mcp.remove.byName') : t('mcp.remove.title', { name: flow.name.trim() });
  });
  let needsShare = $derived(flow?.scope === 'project' && !flow.share);
  const message = (code: string | null | undefined, text: string) => {
    const key = errorKey(code);
    return key ? t(key) : sentence(text);
  };
</script>

<Dialog.Root
  open={flow !== null}
  onOpenChange={(next) => {
    if (!next) mcp.closeRemove();
  }}
>
  <Dialog.Content
    class="sm:max-w-[500px]"
    showCloseButton={flow?.phase !== 'running'}
    data-mcp-remove-dialog={flow?.phase}
    onOpenAutoFocus={(e) => {
      // The safe button, so Enter never runs a removal.
      if (flow?.phase === 'form') return;
      e.preventDefault();
      cancel?.focus();
    }}
    onEscapeKeydown={(e) => {
      if (flow?.phase === 'running') e.preventDefault();
    }}
    onInteractOutside={(e) => e.preventDefault()}
  >
    <Dialog.Header>
      <Dialog.Title>{title}</Dialog.Title>
      {#if flow?.phase === 'ownSetup'}
        <Dialog.Description>{t('library.own.body')} {t('library.own.detail')}</Dialog.Description>
      {:else if flow?.phase === 'form'}
        <Dialog.Description>{t('mcp.remove.byNameBody')}</Dialog.Description>
      {/if}
    </Dialog.Header>

    {#if flow}
      {#if flow.phase === 'form'}
        <label class="flex flex-col gap-1">
          <span class="text-[12px] text-muted-foreground">{t('mcp.add.name')}</span>
          <input
            class="h-7 w-full rounded-md border border-border-strong bg-input px-2 font-mono text-[12.5px] text-foreground outline-none focus-visible:border-foreground/50"
            maxlength="200"
            spellcheck="false"
            autocomplete="off"
            bind:value={flow.name}
            data-mcp-remove-name
          />
        </label>
        <ScopePicker scope={flow.scope} {project} onPick={(s) => flow && (flow.scope = s)} />
        <label class="flex items-start gap-2 text-[12.5px] text-body">
          <input type="checkbox" class="mt-0.5" bind:checked={flow.signOut} />
          {t('mcp.remove.signOut')}
        </label>
      {/if}

      {#if (flow.phase === 'review' || flow.phase === 'ownSetup') && flow.plan}
        {#if flow.phase === 'review' && !flow.plan.blocked}
          <label class="flex items-start gap-2 text-[12.5px] text-body">
            <input
              type="checkbox"
              class="mt-0.5"
              checked={flow.signOut}
              onchange={(e) => void mcp.replanRemove(e.currentTarget.checked)}
              data-mcp-sign-out
            />
            {t('mcp.remove.signOut')}
          </label>
        {/if}
        <PlanView plan={flow.plan} warnings={[t('mcp.remove.body')]} />
        {#if flow.scope === 'project' && flow.phase === 'review' && !flow.plan.blocked}
          <label class="flex items-start gap-2 text-[12.5px] text-state-attention">
            <input type="checkbox" class="mt-0.5" bind:checked={flow.share} data-share />
            {t('mcp.scope.share')}
          </label>
        {/if}
      {/if}

      {#if flow.phase === 'planning' || flow.phase === 'running'}
        <p class="flex items-center gap-2 text-[12.5px] text-muted-foreground" aria-live="polite">
          <LoaderCircle class="size-3.5 shrink-0 animate-spin" />
          {flow.phase === 'planning'
            ? t('mcp.add.planning')
            : `${t('library.running')} ${t('library.runningNote')}`}
        </p>
      {/if}

      {#if flow.phase === 'done' && flow.outcome}
        <div class="flex flex-col gap-1 text-[12.5px] leading-5 text-body" data-outcome="ok">
          <p class="whitespace-pre-wrap select-text">{flow.outcome.message}</p>
          {#if flow.outcome.signedOut}<p>{t('mcp.remove.signedOut')}</p>{/if}
        </div>
      {/if}

      {#if flow.phase === 'failed'}
        <div
          class="flex items-start gap-1.5 text-[12.5px] leading-5 text-state-error"
          role="alert"
          data-outcome="failed"
          data-mcp-error={flow.error?.code ?? flow.outcome?.state}
        >
          <CircleAlert class="mt-0.5 size-3.5 shrink-0" />
          <div class="min-w-0 select-text">
            {#if flow.outcome}
              {@const key = stateKey(flow.outcome.state)}
              {#if key}<p>{t(key)}</p>{/if}
              <p class="break-words whitespace-pre-wrap">{flow.outcome.message}</p>
            {:else if flow.error}
              <p class="break-words whitespace-pre-wrap">{message(flow.error.code, flow.error.message)}</p>
            {/if}
          </div>
        </div>
      {/if}

      <Dialog.Footer>
        <div class="contents" use:safeFocus={flow.phase}>
          {#if flow.phase === 'failed' && flow.outcome?.state === 'signOutFailed'}
            <Button
              variant="outline"
              size="sm"
              onclick={() => void mcp.replanRemove(false)}
              data-mcp-remove-without
            >
              {t('mcp.remove.without')}
            </Button>
          {/if}
          <Button
            variant="ghost"
            size="sm"
            bind:ref={cancel}
            disabled={flow.phase === 'running'}
            onclick={() => mcp.closeRemove()}
            data-mcp-cancel
            data-safe
          >
            {t(flow.phase === 'done' || flow.phase === 'failed' ? 'common.close' : 'common.cancel')}
          </Button>
          {#if flow.phase === 'form'}
            <Button
              size="sm"
              disabled={flow.name.trim() === ''}
              onclick={() => void mcp.planRemove()}
              data-mcp-review
            >
              {t('mcp.add.review')}
            </Button>
          {:else if flow.phase === 'review' && flow.plan && !flow.plan.blocked}
            <Button
              variant="destructive"
              size="sm"
              disabled={needsShare || !flow.gate.armed}
              onclick={(e) => void mcp.runRemove(e)}
              data-mcp-run
            >
              {t('mcp.remove.run')}
            </Button>
          {:else if flow.phase === 'ownSetup'}
            <Button
              variant="destructive"
              size="sm"
              disabled={!flow.gate.armed}
              onclick={(e) => void mcp.runRemove(e)}
              data-own-setup-run
            >
              {t('library.own.run')}
            </Button>
          {/if}
        </div>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
