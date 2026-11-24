<script lang="ts">
  // The dialog of one change (W4-06; D5): exactly what will run, the question the adopted
  // default login asks once more, a command a marketplace declares (shown in full and accepted
  // with its own click), and what the CLI said. Focus starts on the safe button; nothing here
  // runs without the user's click (C4).
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { safeFocus } from '$lib/gate.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { MessageKey } from '$lib/i18n/index.svelte';
  import { commandWords } from '$lib/library/model';
  import type { LibraryAction, LibraryScope } from '$lib/library/port';
  import { app, library, ui } from '$lib/stores';

  const t = i18n.t;
  let flow = $derived(library.flow);
  let preview = $derived(flow?.preview ?? null);
  let outcome = $derived(flow?.outcome ?? null);
  // The declared command stays on screen while the default login is asked once more about it.
  let accepting = $derived(flow?.action.kind === 'install' && !!flow.action.acceptSha256);
  let shown = $derived(
    flow?.phase === 'shown' || (flow?.phase === 'ownSetup' && accepting)
      ? (outcome?.shownCommand ?? null)
      : null,
  );
  let cancel: HTMLElement | null = $state(null);

  const subject = (a: LibraryAction) =>
    'id' in a ? (a.id.split('@')[0] ?? a.id) : 'name' in a ? a.name : a.source;
  let title = $derived.by(() => {
    if (!flow) return '';
    if (flow.phase === 'ownSetup') return t('library.own.title');
    if (flow.phase === 'shown') return t('library.shownTitle');
    if (flow.phase === 'done') return t('library.done');
    if (flow.phase === 'failed') return t('library.failed');
    return t(`library.do.${flow.action.kind}`, { name: subject(flow.action) });
  });

  const WARN: Partial<Readonly<Record<LibraryAction['kind'], MessageKey>>> = {
    install: 'library.review.warnInstall',
    marketplaceAdd: 'library.review.warnAdd',
    uninstall: 'library.review.warnUninstall',
    marketplaceRemove: 'library.review.warnRemove',
  };
  let writes = $derived((preview?.writes ?? []).map((w) => t(`library.write.${w}` as MessageKey)).join(', '));

  // Install: which scopes can be picked. Local and project need a project; the open chat's
  // project is offered when the view shows the account only.
  let projectId = $derived(library.projectId ?? app.chat(ui.chatId ?? '')?.session.projectId ?? null);
  let projectName = $derived((projectId && app.project(projectId)?.name) || '');
  function pickScope(scope: LibraryScope): void {
    const action = flow?.action;
    if (!flow || action?.kind !== 'install') return;
    void library.replan({ ...action, scope }, scope === 'user' ? null : projectId);
  }
  let needsShare = $derived(
    flow?.action.kind === 'install' && flow.action.scope === 'project' && !flow.share,
  );
  let hasProjectScope = $derived(!!preview?.folderPath);
  let pluginChange = $derived(flow ? 'id' in flow.action : false);

  /** After an install with options still unset: its options instead of this dialog. */
  function configureNow(e: MouseEvent): void {
    if (flow?.action.kind !== 'install') return;
    // Read before the dialog closes: `flow` is gone afterwards.
    const { action, projectId: project } = flow;
    library.cancelFlow();
    void library.openOptions(action.id, project, e);
  }

  function onOpenChange(next: boolean): void {
    if (!next) library.cancelFlow();
  }
</script>

<Dialog.Root open={flow !== null} {onOpenChange}>
  <Dialog.Content
    class="sm:max-w-[500px]"
    showCloseButton={flow?.phase !== 'running'}
    data-library-dialog={flow?.phase}
    onOpenAutoFocus={(e) => {
      // The safe button, so Enter never runs a change.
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
      {:else if shown && outcome}
        <Dialog.Description>
          {t('library.shownBody', {
            marketplace: shown.marketplace ?? '',
            plugin: shown.pluginId ?? '',
          })}
        </Dialog.Description>
      {/if}
    </Dialog.Header>

    {#if flow}
      {#if flow.phase === 'loading'}
        <p class="text-[12.5px] text-muted-foreground">{t('library.review.loading')}</p>
      {/if}

      {#if shown}
        {#if shown.matched === false}
          <p class="text-[12.5px] text-state-attention" role="alert">{t('library.shownAgain')}</p>
        {/if}
        <pre
          class="max-h-56 overflow-auto rounded-lg border border-border-strong bg-code px-3 py-2 font-mono text-[12px] leading-5 wrap-anywhere whitespace-pre-wrap text-foreground select-text"
          dir="ltr"
          data-shown-command>{shown.command}</pre>
        {#if outcome?.message}
          <p class="text-[12px] leading-4.5 whitespace-pre-wrap text-muted-foreground select-text">
            {outcome.message}
          </p>
        {/if}
        {#if shown.hiddenCharacters}
          <p class="text-[12.5px] text-state-error" role="alert">{t('library.shownHidden')}</p>
        {/if}
        {#if shown.truncated}
          <p class="text-[12.5px] text-state-error" role="alert">{t('library.shownTruncated')}</p>
        {/if}
      {/if}

      {#if preview && flow.phase !== 'loading' && flow.phase !== 'done' && flow.phase !== 'failed' && !shown?.truncated}
        {#if flow.phase === 'review' && flow.action.kind === 'install' && projectId}
          <fieldset class="flex flex-col gap-1 text-[12.5px] text-body">
            <legend class="mb-1 text-[12px] text-muted-foreground">{t('library.review.scope')}</legend>
            {#each [['user', t('library.review.scopeUser')], ['local', t( 'library.review.scopeLocal', { project: projectName } )], ['project', t( 'library.review.scopeProject', { project: projectName } )]] as [scope, text] (scope)}
              {#if scope === 'user' || projectId}
                <label class="flex items-center gap-2">
                  <input
                    type="radio"
                    name="library-scope"
                    checked={flow.action.scope === scope}
                    onchange={() => pickScope(scope as LibraryScope)}
                    data-scope={scope}
                  />
                  {text}
                </label>
              {/if}
            {/each}
            {#if flow.action.scope === 'project'}
              <label class="mt-1 flex items-start gap-2 text-state-attention">
                <input type="checkbox" class="mt-0.5" bind:checked={flow.share} data-share />
                {t('library.review.share')}
              </label>
            {/if}
          </fieldset>
        {/if}
        {#if flow.phase === 'review' && flow.action.kind === 'uninstall'}
          <label class="flex items-center gap-2 text-[12.5px] text-body">
            <input
              type="checkbox"
              checked={flow.action.keepData}
              onchange={(e) => {
                const action = flow?.action;
                if (action?.kind === 'uninstall')
                  void library.replan(
                    { ...action, keepData: e.currentTarget.checked },
                    flow?.projectId ?? null,
                  );
              }}
              data-keep-data
            />
            {t('library.review.keepData')}
          </label>
        {/if}

        <div class="flex flex-col gap-1">
          <p class="text-[12px] text-muted-foreground">
            {t(shown ? 'library.shownRuns' : 'library.review.runs')},
            {hasProjectScope
              ? t('library.review.project', { path: preview.folderPath ?? '' })
              : t('library.review.account')}:
          </p>
          <pre
            class="overflow-x-auto rounded-lg border border-border bg-code px-3 py-2 font-mono text-[12px] leading-5 wrap-anywhere whitespace-pre-wrap text-foreground select-text"
            data-command-line>{#each commandWords(preview) as word, i (i)}{i > 0 ? ' ' : ''}<span
                class="inline-block max-w-full">{word}</span
              >{/each}</pre>
          <p class="text-[12px] leading-4.5 text-muted-foreground">
            {t('library.review.writes', { files: writes })}.
            {#if preview.network}{t('library.review.network')}{/if}
          </p>
        </div>
        {@const warn = WARN[flow.action.kind]}
        {#if warn && flow.phase === 'review'}
          <p class="flex items-start gap-1.5 text-[12.5px] leading-5 text-body" data-warning>
            <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-state-attention" />{t(warn)}
          </p>
        {/if}
        {#if preview.policyLocked}
          <p class="text-[12.5px] text-body" data-policy-locked>{t('library.locked')}</p>
        {/if}
      {/if}

      {#if flow.phase === 'running'}
        <p class="flex items-center gap-2 text-[12.5px] text-muted-foreground" aria-live="polite">
          <LoaderCircle class="size-3.5 shrink-0 animate-spin" />{t('library.running')}
          {t('library.runningNote')}
        </p>
      {/if}

      {#if flow.phase === 'done' && outcome}
        <div class="flex flex-col gap-1 text-[12.5px] leading-5 text-body" data-outcome="ok">
          <p class="whitespace-pre-wrap select-text">{outcome.message}</p>
          {#if outcome.alreadyInGoalState}<p>{t('library.already')}</p>{/if}
          {#if outcome.keptData}<p>{t('library.keptData')}</p>{/if}
          {#if outcome.savedKept}<p>{t('library.savedKept')}</p>{/if}
          {#if outcome.uninstalled.length > 0}
            <p>{t('library.alsoRemoved', { names: outcome.uninstalled.join(', ') })}</p>
          {/if}
          {#if outcome.unsetOptionCount}
            <p class="text-state-attention">
              {outcome.unsetOptionCount === 1
                ? t('library.unset.one')
                : t('library.unset', { count: outcome.unsetOptionCount })}
            </p>
          {/if}
          {#if library.reloaded}
            {@const r = library.reloaded}
            <p data-reloaded>
              {r.reloaded + r.held + r.failed === 0
                ? t('library.reloadNone')
                : [
                    t('library.reloaded', { reloaded: r.reloaded }),
                    r.held ? t('library.reloadHeld', { held: r.held }) : '',
                    r.failed ? t('library.reloadFailed', { failed: r.failed }) : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
            </p>
          {/if}
        </div>
      {/if}

      {#if flow.phase === 'failed' || flow.error}
        <div
          class="flex items-start gap-1.5 text-[12.5px] leading-5 text-state-error"
          role="alert"
          data-outcome="failed"
        >
          <CircleAlert class="mt-0.5 size-3.5 shrink-0" />
          <div class="min-w-0 select-text">
            <p class="break-words whitespace-pre-wrap">
              {flow.error?.code === 'trustRequired'
                ? t('library.trustRequired')
                : (flow.error?.message ?? outcome?.message ?? '')}
            </p>
            {#if outcome?.commandFailed}<p>{t('library.commandFailed')}</p>{/if}
            {#if flow.error?.code ?? outcome?.failureCode}
              <p class="text-[11.5px] text-muted-foreground">
                {t('library.failedCode', { code: flow.error?.code ?? outcome?.failureCode ?? '' })}
              </p>
            {/if}
          </div>
        </div>
      {/if}

      <Dialog.Footer>
        <div class="contents" use:safeFocus={flow.phase}>
          {#if flow.phase === 'done' && pluginChange}
            <Button
              variant="outline"
              size="sm"
              disabled={library.reloading}
              onclick={(e) => void library.reloadChats(e)}
              data-reload-chats
            >
              {#if library.reloading}<LoaderCircle class="size-3.5 animate-spin" />{/if}
              {t('library.reload')}
            </Button>
          {/if}
          {#if flow.phase === 'done' && flow.action.kind === 'install' && outcome?.unsetOptionCount}
            <Button variant="outline" size="sm" onclick={configureNow} data-configure-now>
              {t('library.plugin.configure')}
            </Button>
          {/if}
          <Button
            variant="ghost"
            size="sm"
            bind:ref={cancel}
            disabled={flow.phase === 'running'}
            onclick={() => library.cancelFlow()}
            data-library-cancel
            data-safe
          >
            {t(flow.phase === 'done' || flow.phase === 'failed' ? 'common.close' : 'common.cancel')}
          </Button>
          {#if flow.phase === 'review' && preview && !preview.policyLocked}
            <Button
              size="sm"
              variant={flow.action.kind === 'uninstall' || flow.action.kind === 'marketplaceRemove'
                ? 'destructive'
                : 'default'}
              disabled={needsShare || flow.planning || !flow.gate.armed}
              onclick={(e) => void library.confirm(e)}
              data-library-run
            >
              {t('library.review.run')}
            </Button>
          {:else if flow.phase === 'ownSetup'}
            <Button
              variant="destructive"
              size="sm"
              disabled={!flow.gate.armed}
              onclick={(e) => void library.confirmOwnSetup(e)}
              data-own-setup-run
            >
              {t('library.own.run')}
            </Button>
          {:else if shown && !shown.truncated}
            <Button
              variant="destructive"
              size="sm"
              disabled={!flow.gate.armed}
              onclick={(e) => void library.confirm(e)}
              data-accept-command
            >
              {t('library.shownRun')}
            </Button>
          {/if}
        </div>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
