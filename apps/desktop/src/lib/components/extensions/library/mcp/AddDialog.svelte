<script lang="ts">
  // Adds an MCP server (W4-07; D5): a form (by hand, or what a registry entry asks for), then
  // exactly what will run, the question the adopted default login asks once more, and what the
  // CLI said. Focus starts on the safe button in the review; nothing runs without its own click
  // (C4). Typed values leave the form with the run and are never shown again.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { safeFocus } from '$lib/gate.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { MessageKey } from '$lib/i18n/index.svelte';
  import {
    clashes,
    errorKey,
    missingInputs,
    sentence,
    stateKey,
    type KnownServer,
  } from '$lib/library/mcpModel';
  import type { LibraryScope } from '$lib/library/port';
  import { app, library, links } from '$lib/stores';
  import EntryInputs from './EntryInputs.svelte';
  import FieldRows from './FieldRows.svelte';
  import PlanView from './PlanView.svelte';
  import ScopePicker from './ScopePicker.svelte';

  let { known }: { known: readonly KnownServer[] } = $props();
  const t = i18n.t;
  const mcp = library.mcp;
  let flow = $derived(mcp.add);
  let cancel: HTMLElement | null = $state(null);
  let project = $derived((flow?.projectId && app.project(flow.projectId)?.name) || '');

  const field =
    'h-7 w-full rounded-md border border-border-strong bg-input px-2 text-[12.5px] text-foreground outline-none placeholder:text-faint focus-visible:border-foreground/50';

  let title = $derived.by(() => {
    if (!flow) return '';
    if (flow.phase === 'ownSetup') return t('library.own.title');
    if (flow.phase === 'done') return t('library.done');
    if (flow.phase === 'failed') return t('library.failed');
    if (flow.phase === 'review' || flow.phase === 'running')
      return t('mcp.review.title', { name: flow.name.trim() });
    return flow.entry
      ? t('mcp.add.titleNamed', { name: flow.entry.title ?? flow.entry.name })
      : t('mcp.add.title');
  });
  let ready = $derived.by(() => {
    if (!flow || flow.name.trim() === '') return false;
    if (flow.entry) return flow.option !== null && missingInputs(flow.option, flow.typed).length === 0;
    return flow.form.kind === 'local' ? flow.form.command.trim() !== '' : flow.form.url.trim() !== '';
  });
  let taken = $derived(
    flow?.plan ? clashes(flow.name.trim(), flow.scope, flow.projectId, known, flow.plan) : [],
  );
  const scopeName = (s: LibraryScope) => t(`library.scope.${s}` as MessageKey);
  let warnings = $derived.by(() => {
    if (!flow) return [];
    const out: string[] = [];
    if (taken.length === 1 && taken[0] === flow.scope) out.push(t('mcp.review.clashSame'));
    else if (taken.length > 0) out.push(t('mcp.review.clash', { scopes: taken.map(scopeName).join(', ') }));
    if (flow.entry) out.push(t('mcp.registry.untrusted'));
    if (flow.entry?.status === 'deprecated') out.push(t('mcp.entry.deprecated'));
    return out;
  });
  let needsShare = $derived(flow?.scope === 'project' && !flow.share);

  function setForm(patch: Partial<NonNullable<typeof flow>['form']>): void {
    if (flow) flow.form = { ...flow.form, ...patch };
  }
  const message = (code: string | null | undefined, text: string) => {
    const key = errorKey(code);
    return key ? t(key) : sentence(text);
  };
</script>

<Dialog.Root
  open={flow !== null}
  onOpenChange={(next) => {
    if (!next) mcp.closeAdd();
  }}
>
  <Dialog.Content
    class="sm:max-w-[540px]"
    showCloseButton={flow?.phase !== 'running'}
    data-mcp-add-dialog={flow?.phase}
    onEscapeKeydown={(e) => {
      if (flow?.phase === 'running') e.preventDefault();
    }}
    onInteractOutside={(e) => e.preventDefault()}
  >
    <Dialog.Header>
      <Dialog.Title>{title}</Dialog.Title>
      {#if flow?.phase === 'ownSetup'}
        <Dialog.Description>{t('library.own.body')} {t('library.own.detail')}</Dialog.Description>
      {:else if flow?.entry && flow.registry && flow.phase !== 'done'}
        <Dialog.Description>
          {t('mcp.add.entry', {
            name: flow.entry.name,
            version: flow.entry.version,
            registry: flow.registry.name,
          })}
          {#if flow.entry.repositoryUrl}
            {@const href = flow.entry.repositoryUrl}
            <button
              type="button"
              class="text-foreground underline decoration-border-strong underline-offset-[3px]"
              title={href}
              onclick={() => links.request(href)}
            >
              {t('mcp.entry.source')}
            </button>
          {/if}
        </Dialog.Description>
      {/if}
    </Dialog.Header>

    {#if flow}
      <div class="-mx-1 flex max-h-[62vh] flex-col gap-3 overflow-y-auto px-1">
        {#if flow.phase === 'form' || flow.phase === 'planning'}
          <label class="flex flex-col gap-1">
            <span class="text-[12px] text-muted-foreground">{t('mcp.add.name')}</span>
            <input
              class="{field} font-mono"
              maxlength="64"
              spellcheck="false"
              autocomplete="off"
              bind:value={flow.name}
              data-mcp-name
            />
          </label>

          {#if flow.entry}
            <EntryInputs {flow} />
          {:else}
            <fieldset class="flex gap-4 text-[12.5px] text-body">
              <legend class="mb-1 text-[12px] text-muted-foreground">{t('mcp.add.kind')}</legend>
              {#each ['local', 'remote'] as const as kind (kind)}
                <label class="flex items-center gap-2">
                  <input
                    type="radio"
                    name="mcp-kind"
                    checked={flow.form.kind === kind}
                    onchange={() => setForm({ kind })}
                    data-mcp-kind={kind}
                  />
                  {t(kind === 'local' ? 'mcp.add.local' : 'mcp.add.remote')}
                </label>
              {/each}
            </fieldset>
            {#if flow.form.kind === 'local'}
              <label class="flex flex-col gap-1">
                <span class="text-[12px] text-muted-foreground">{t('mcp.add.command')}</span>
                <input
                  class="{field} font-mono"
                  spellcheck="false"
                  autocomplete="off"
                  placeholder={t('mcp.add.commandHint')}
                  value={flow.form.command}
                  oninput={(e) => setForm({ command: e.currentTarget.value })}
                  data-mcp-command
                />
              </label>
              <label class="flex flex-col gap-1">
                <span class="text-[12px] text-muted-foreground">{t('mcp.add.args')}</span>
                <textarea
                  class="{field} h-auto py-1 font-mono"
                  rows="3"
                  spellcheck="false"
                  value={flow.form.args}
                  oninput={(e) => setForm({ args: e.currentTarget.value })}
                  data-mcp-args></textarea>
                <span class="text-[11.5px] leading-4.5 text-muted-foreground">{t('mcp.add.argsHint')}</span>
              </label>
              <FieldRows {flow} which="env" />
            {:else}
              <label class="flex flex-col gap-1">
                <span class="text-[12px] text-muted-foreground">{t('mcp.add.url')}</span>
                <input
                  class="{field} font-mono"
                  spellcheck="false"
                  autocomplete="off"
                  placeholder="https://"
                  value={flow.form.url}
                  oninput={(e) => setForm({ url: e.currentTarget.value })}
                  data-mcp-url
                />
              </label>
              <label class="flex flex-col gap-1">
                <span class="text-[12px] text-muted-foreground">{t('mcp.add.transport')}</span>
                <select
                  class={field}
                  value={flow.form.transport}
                  onchange={(e) => setForm({ transport: e.currentTarget.value === 'sse' ? 'sse' : 'http' })}
                >
                  <option value="http">{t('mcp.add.http')}</option>
                  <option value="sse">{t('mcp.add.sse')}</option>
                </select>
              </label>
              <FieldRows {flow} which="headers" />
              <details class="text-[12.5px] text-body">
                <summary class="cursor-default text-[12px] text-muted-foreground">
                  {t('mcp.add.oauth')}
                </summary>
                <div class="mt-1.5 grid grid-cols-3 gap-2">
                  <input
                    class="{field} font-mono"
                    placeholder={t('mcp.add.clientId')}
                    aria-label={t('mcp.add.clientId')}
                    spellcheck="false"
                    autocomplete="off"
                    value={flow.form.clientId}
                    oninput={(e) => setForm({ clientId: e.currentTarget.value })}
                    data-mcp-client-id
                  />
                  <input
                    class="{field} font-mono"
                    type="password"
                    placeholder={t('mcp.add.clientSecret')}
                    aria-label={t('mcp.add.clientSecret')}
                    autocomplete="new-password"
                    value={flow.form.clientSecret}
                    oninput={(e) => setForm({ clientSecret: e.currentTarget.value })}
                    data-mcp-client-secret
                  />
                  <input
                    class="{field} font-mono"
                    inputmode="numeric"
                    placeholder={t('mcp.add.callbackPort')}
                    aria-label={t('mcp.add.callbackPort')}
                    autocomplete="off"
                    value={flow.form.callbackPort}
                    oninput={(e) => setForm({ callbackPort: e.currentTarget.value })}
                  />
                </div>
                <p class="mt-1 text-[11.5px] leading-4.5 text-muted-foreground">{t('mcp.add.oauthHint')}</p>
              </details>
            {/if}
          {/if}
          <ScopePicker scope={flow.scope} {project} onPick={(s) => flow && (flow.scope = s)} />
        {/if}

        {#if (flow.phase === 'review' || flow.phase === 'ownSetup') && flow.plan}
          <PlanView plan={flow.plan} {warnings} />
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
            {#if flow.reconnected}
              {@const r = flow.reconnected}
              <p data-reconnected>
                {r.reconnected + r.nextStart + r.failed === 0
                  ? t('mcp.done.noChats')
                  : [
                      r.reconnected === 1
                        ? t('mcp.done.reconnected.one')
                        : r.reconnected
                          ? t('mcp.done.reconnected', { count: r.reconnected })
                          : '',
                      r.nextStart === 1
                        ? t('mcp.done.later.one')
                        : r.nextStart
                          ? t('mcp.done.later', { count: r.nextStart })
                          : '',
                      r.failed ? t('mcp.done.notReconnected', { count: r.failed }) : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
              </p>
            {:else}<p class="text-muted-foreground">{t('mcp.done.nextStart')}</p>{/if}
          </div>
        {/if}
      </div>

      {#if flow.phase === 'failed' || flow.error}
        <div
          class="flex items-start gap-1.5 text-[12.5px] leading-5 text-state-error"
          role="alert"
          data-outcome="failed"
          data-mcp-error={flow.error?.code ?? flow.outcome?.state}
        >
          <CircleAlert class="mt-0.5 size-3.5 shrink-0" />
          <div class="min-w-0 select-text">
            {#if flow.outcome && !flow.outcome.ok}
              {@const key = stateKey(flow.outcome.state)}
              {#if key}<p>{t(key)}</p>{/if}
              <p class="break-words whitespace-pre-wrap">{flow.outcome.message}</p>
            {:else if flow.error}
              <p class="break-words whitespace-pre-wrap">{message(flow.error.code, flow.error.message)}</p>
            {/if}
            {#if flow.phase === 'failed'}
              <p class="text-[11.5px] text-muted-foreground">{t('mcp.failed.values')}</p>
            {/if}
          </div>
        </div>
      {/if}

      <Dialog.Footer>
        <div class="contents" use:safeFocus={flow.phase}>
          {#if flow.phase === 'done'}
            {#if mcp.added.get(library.profileId ?? '')?.some((s) => s.name === flow.name.trim() && s.remote)}
              <Button
                variant="outline"
                size="sm"
                onclick={() => {
                  const target = { server: flow.name.trim(), scope: flow.scope, projectId: flow.projectId };
                  mcp.closeAdd();
                  mcp.startSignIn(target);
                }}
                data-mcp-sign-in-now
              >
                {t('mcp.done.signIn')}
              </Button>
            {/if}
            <Button variant="outline" size="sm" onclick={(e) => void mcp.reconnect(e)} data-mcp-reconnect>
              {t('mcp.done.reconnect')}
            </Button>
          {/if}
          {#if flow.phase === 'review' || flow.phase === 'ownSetup' || flow.phase === 'failed'}
            <Button variant="outline" size="sm" onclick={() => mcp.editAdd()} data-mcp-edit>
              {t(flow.phase === 'failed' ? 'mcp.failed.edit' : 'mcp.review.back')}
            </Button>
          {/if}
          <Button
            variant="ghost"
            size="sm"
            bind:ref={cancel}
            disabled={flow.phase === 'running'}
            onclick={() => mcp.closeAdd()}
            data-mcp-cancel
            data-safe
          >
            {t(flow.phase === 'done' || flow.phase === 'failed' ? 'common.close' : 'common.cancel')}
          </Button>
          {#if flow.phase === 'form' || flow.phase === 'planning'}
            <Button
              size="sm"
              disabled={!ready || flow.phase === 'planning'}
              onclick={(e) => void mcp.reviewAdd(e)}
              data-mcp-review
            >
              {t('mcp.add.review')}
            </Button>
          {:else if flow.phase === 'review' && flow.plan && !flow.plan.blocked}
            <Button
              size="sm"
              disabled={needsShare || !flow.gate.armed}
              onclick={(e) => void mcp.runAdd(e)}
              data-mcp-run
            >
              {t('library.review.run')}
            </Button>
          {:else if flow.phase === 'ownSetup'}
            <Button
              variant="destructive"
              size="sm"
              disabled={!flow.gate.armed}
              onclick={(e) => void mcp.runAdd(e)}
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
