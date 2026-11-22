<script lang="ts">
  // Add account (docs/design/ui-sessions.md 1, chat-structured.md 6): identity, then the
  // CLI's own sign-in in the browser it opens (the embedded console only as a fallback,
  // inside this dialog), then the result. Nothing here reads codes or tokens, types into the
  // console or answers its screens (hard constraints 2, 4, 10). No e-mail is shown.
  import Check from '@lucide/svelte/icons/check';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import Globe from '@lucide/svelte/icons/globe';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import KeyRound from '@lucide/svelte/icons/key-round';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import RotateCw from '@lucide/svelte/icons/rotate-cw';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import UserCheck from '@lucide/svelte/icons/user-check';
  import { Dialog as DialogPrimitive } from 'bits-ui';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { ACCOUNT_COLORS, authMethodKey, MAX_LABEL, signInOutcome } from '$lib/accounts/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts } from '$lib/stores';
  import { sizeFor } from '$lib/terminal/theme';
  import { cn } from '$lib/utils';
  import ProfileAvatar from '../ProfileAvatar.svelte';
  // The console (xterm.js) is only the fallback: it loads when it is first shown.
  const loadTerminal = () => import('../Terminal.svelte');

  const t = i18n.t;
  const flow = accounts.flow;

  let step = $derived(flow.step);
  let wide = $derived(step.name === 'signIn' && step.mode === 'console');
  let termBox: HTMLElement | undefined = $state();

  // The console of the sign-in step opens once its box has a size.
  $effect(() => {
    if (
      step.name !== 'signIn' ||
      step.mode !== 'console' ||
      step.terminal ||
      flow.busy ||
      flow.error ||
      !termBox
    )
      return;
    const rect = termBox.getBoundingClientRect();
    void flow.openTerminal(sizeFor(rect.width || 920, rect.height || 420));
  });

  let outcome = $derived(step.name === 'result' ? signInOutcome(step.profile) : null);
  let methodKey = $derived(
    step.name === 'result' ? authMethodKey(step.profile.profile.identityPin?.authMethod) : null,
  );
  let sameAs = $derived(
    step.name === 'result'
      ? step.profile.sameAccountAs.map((id) => accounts.view(id)?.profile.label ?? id).join(', ')
      : '',
  );

  const date = (ms: number) =>
    new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

  function onOpenChange(open: boolean): void {
    if (!open) {
      if (step.name === 'result') flow.finish();
      else flow.cancel();
    }
  }
</script>

<Dialog.Root open={flow.open} {onOpenChange}>
  <Dialog.Portal>
    <Dialog.Overlay />
    <DialogPrimitive.Content
      escapeKeydownBehavior={wide ? 'ignore' : 'close'}
      interactOutsideBehavior={wide ? 'ignore' : 'close'}
      onOpenAutoFocus={(event) => {
        if (wide) event.preventDefault();
      }}
      class={cn(
        'fixed top-1/2 left-1/2 z-50 flex -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border-strong bg-card text-card-foreground shadow-popover outline-none duration-150 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-[0.98] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98]',
        wide
          ? 'h-[min(640px,calc(100vh-72px))] w-[min(960px,calc(100vw-48px))]'
          : 'max-h-[calc(100vh-72px)] w-[min(520px,calc(100vw-48px))]',
      )}
    >
      {#if step.name === 'identity'}
        <div class="flex flex-col gap-5 overflow-y-auto p-6">
          <header>
            <DialogPrimitive.Title class="text-[17px] leading-6 font-semibold text-foreground">
              {t('addAccount.title')}
            </DialogPrimitive.Title>
            <DialogPrimitive.Description class="mt-1 text-[13px] leading-5 text-muted-foreground">
              {t('addAccount.body')}
            </DialogPrimitive.Description>
          </header>

          {#if flow.canAdopt}
            <div
              class="flex items-start gap-3 rounded-xl border border-border-strong bg-hover p-3.5"
              data-adopt-card
            >
              <span
                class="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-card text-foreground"
              >
                <UserCheck class="size-4" />
              </span>
              <div class="min-w-0 flex-1">
                <p class="text-[13.5px] leading-5 font-medium text-foreground">
                  {t('addAccount.adopt.title')}
                </p>
                <p class="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
                  {t('addAccount.adopt.body')}
                </p>
                <p class="mt-1 text-[12.5px] leading-5 text-muted-foreground">
                  {t('addAccount.adopt.desktop')}
                </p>
              </div>
              <Button
                size="sm"
                disabled={!!flow.busy || !!flow.labelProblem}
                onclick={() => void flow.useExisting()}
              >
                {#if flow.busy === 'adopt'}<LoaderCircle class="animate-spin" />{/if}
                {t('addAccount.adopt.action')}
              </Button>
            </div>
          {:else if flow.detecting}
            <p class="flex items-center gap-2 text-[12.5px] text-faint">
              <LoaderCircle class="size-3.5 animate-spin" />{t('addAccount.detecting')}
            </p>
          {/if}

          <div class="flex flex-col gap-1.5">
            <label for="account-label" class="text-[13px] font-medium text-foreground">
              {t('addAccount.label')}
            </label>
            <div class="flex items-center gap-2.5">
              <ProfileAvatar label={flow.label || '?'} color={flow.color} size={32} />
              <input
                id="account-label"
                class="h-9 min-w-0 flex-1 rounded-md border border-border-strong bg-input px-3 text-[13.5px] text-foreground outline-none focus-visible:border-foreground/50 focus-visible:outline-none"
                maxlength={MAX_LABEL + 10}
                spellcheck="false"
                aria-invalid={flow.labelProblem === 'tooLong' ? 'true' : undefined}
                bind:value={flow.label}
                onkeydown={(e) => {
                  if (e.key === 'Enter') void flow.continue();
                }}
              />
            </div>
            {#if flow.labelProblem === 'tooLong'}
              <p class="text-[12px] text-state-error">{t('addAccount.labelTooLong', { max: MAX_LABEL })}</p>
            {/if}
          </div>

          <fieldset class="flex flex-col gap-2">
            <legend class="mb-2 text-[13px] font-medium text-foreground">{t('addAccount.color')}</legend>
            <div class="flex flex-wrap gap-2">
              {#each ACCOUNT_COLORS as color, i (color)}
                <label
                  class={cn(
                    'grid size-8 cursor-default place-items-center rounded-full border-2 transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
                    flow.color === color
                      ? 'border-foreground'
                      : 'border-transparent hover:border-border-strong',
                  )}
                  title={t('addAccount.colorN', { n: i + 1 })}
                >
                  <input
                    type="radio"
                    name="account-color"
                    class="sr-only"
                    value={color}
                    checked={flow.color === color}
                    aria-label={t('addAccount.colorN', { n: i + 1 })}
                    onchange={() => (flow.color = color)}
                  />
                  <span class="size-5 rounded-full" style:background={color}></span>
                </label>
              {/each}
            </div>
          </fieldset>

          {#if flow.error}
            <p class="text-[12.5px] text-state-error select-text" role="alert">
              {t('addAccount.error', { message: flow.error.message })}
            </p>
          {/if}
        </div>
        <footer class="flex justify-end gap-2 border-t border-border px-6 py-3.5">
          <Button variant="ghost" onclick={() => flow.cancel()}>{t('common.cancel')}</Button>
          <Button disabled={!!flow.busy || !!flow.labelProblem} onclick={() => void flow.continue()}>
            {#if flow.busy === 'create'}<LoaderCircle class="animate-spin" />{/if}
            {t('addAccount.continue')}
          </Button>
        </footer>
      {:else if step.name === 'signIn' && step.mode === 'browser'}
        <header class="flex items-start gap-3 px-6 pt-6 pb-2">
          <ProfileAvatar label={step.profile.profile.label} color={step.profile.profile.color} size={28} />
          <div class="min-w-0 flex-1">
            <DialogPrimitive.Title class="text-[16px] leading-6 font-semibold text-foreground">
              {t('addAccount.signIn.title', { label: step.profile.profile.label })}
            </DialogPrimitive.Title>
            <DialogPrimitive.Description
              class="mt-0.5 flex items-start gap-1.5 text-[12.5px] leading-5 text-muted-foreground"
            >
              <ShieldCheck class="mt-0.5 size-3.5 shrink-0" />
              {t('signIn.browser.privacy')}
            </DialogPrimitive.Description>
          </div>
        </header>
        <div class="flex flex-col items-center px-8 pt-6 pb-7 text-center" data-signin-browser>
          <span class="relative grid size-16 place-items-center">
            {#if !step.ended && !step.needsConsole && !flow.error}
              <span
                class="absolute inset-0 animate-spin rounded-full border-2 border-border border-t-foreground/70 [animation-duration:1.4s]"
                aria-hidden="true"
              ></span>
            {:else}
              <span class="absolute inset-0 rounded-full border-2 border-border" aria-hidden="true"></span>
            {/if}
            <Globe class="size-6 text-foreground" />
          </span>
          <h3 class="mt-5 text-[17px] leading-6 font-semibold text-foreground">
            {t('signIn.browser.title')}
          </h3>
          <p class="mt-1.5 max-w-[380px] text-[13px] leading-5 text-muted-foreground">
            {t('signIn.browser.body', { label: step.profile.profile.label })}
          </p>
          <p class="mt-4 flex min-h-5 items-center gap-2 text-[12.5px]" role="status">
            {#if flow.error}
              <CircleAlert class="size-3.5 shrink-0 text-state-error" />
              <span class="text-state-error select-text">
                {t('addAccount.error', { message: flow.error.message })}
              </span>
            {:else if step.needsConsole}
              <SquareTerminal class="size-3.5 shrink-0 text-state-attention" />
              <span class="text-body">{t('signIn.browser.needsConsole')}</span>
            {:else if step.ended}
              <span class="text-muted-foreground">{t('signIn.browser.ended')}</span>
            {:else if step.reattached}
              <span class="text-muted-foreground">{t('signIn.browser.reattached')}</span>
            {:else if step.notYet}
              <span class="text-muted-foreground">{t('signIn.browser.notYet')}</span>
            {:else if flow.busy === 'browser'}
              <LoaderCircle class="size-3.5 animate-spin text-muted-foreground" />
              <span class="text-muted-foreground">{t('signIn.browser.starting')}</span>
            {:else}
              <span class="text-faint">{t('signIn.browser.waiting')}</span>
            {/if}
          </p>
        </div>
        <footer class="flex items-center gap-2 border-t border-border px-6 py-3.5">
          <Button
            variant={step.needsConsole ? 'default' : 'ghost'}
            size="sm"
            class={step.needsConsole ? '' : 'text-muted-foreground'}
            onclick={() => flow.openConsole()}
          >
            <SquareTerminal />{t('signIn.console.open')}
          </Button>
          <span class="flex-1"></span>
          <Button variant="ghost" onclick={() => flow.cancel()}>{t('common.cancel')}</Button>
          {#if step.ended || flow.error}
            <Button variant="outline" disabled={!!flow.busy} onclick={() => flow.tryAgain()}>
              <RotateCw />{t('addAccount.tryAgain')}
            </Button>
          {/if}
          <Button
            variant={step.needsConsole ? 'outline' : 'default'}
            disabled={!!flow.busy}
            onclick={() => void flow.checkSignIn()}
          >
            {#if flow.busy === 'check'}<LoaderCircle class="animate-spin" />{/if}
            {t('addAccount.check')}
          </Button>
        </footer>
      {:else if step.name === 'signIn'}
        <header class="flex items-start gap-3 px-6 pt-5 pb-3">
          <ProfileAvatar label={step.profile.profile.label} color={step.profile.profile.color} size={28} />
          <div class="min-w-0 flex-1">
            <DialogPrimitive.Title class="text-[16px] leading-6 font-semibold text-foreground">
              {t('addAccount.signIn.title', { label: step.profile.profile.label })}
            </DialogPrimitive.Title>
            <DialogPrimitive.Description
              class="mt-0.5 flex items-start gap-1.5 text-[13px] leading-5 text-muted-foreground"
            >
              <ShieldCheck class="mt-0.5 size-3.5 shrink-0" />
              {t('addAccount.signIn.body')}
            </DialogPrimitive.Description>
          </div>
        </header>
        <div class="flex min-h-0 flex-1 flex-col px-6" bind:this={termBox}>
          {#if step.terminal}
            {#await loadTerminal() then { default: Terminal }}
              <Terminal
                source={step.terminal}
                autofocus
                label={t('addAccount.signIn.terminal')}
                onEvent={(event) => flow.onTerminalEvent(event)}
              />
            {/await}
          {:else}
            <div
              class="flex min-h-0 flex-1 items-center justify-center gap-2.5 rounded-xl border border-border bg-black text-[13px] text-muted-foreground"
            >
              {#if flow.error}
                <CircleAlert class="size-4 text-state-error" />
                <span class="max-w-[560px] select-text">
                  {t('addAccount.error', { message: flow.error.message })}
                </span>
              {:else}
                <LoaderCircle class="size-4 animate-spin" />{t('addAccount.signIn.starting')}
              {/if}
            </div>
          {/if}
        </div>
        <footer class="flex items-center gap-2 px-6 pt-3 pb-4">
          <p class="min-w-0 flex-1 text-[12.5px] text-muted-foreground" role="status">
            {#if step.ended}
              {t('addAccount.signIn.ended')}
            {:else if step.notYet}
              {t('addAccount.signIn.notYet')}
            {:else if step.reattached}
              {t('addAccount.signIn.reattached')}
            {:else if flow.error && step.terminal}
              <span class="text-state-error">{t('addAccount.error', { message: flow.error.message })}</span>
            {/if}
          </p>
          <Button variant="ghost" onclick={() => flow.cancel()}>{t('common.cancel')}</Button>
          {#if step.ended || (flow.error && !step.terminal)}
            <Button variant="outline" disabled={!!flow.busy} onclick={() => flow.tryAgain()}>
              <RotateCw />{t('addAccount.tryAgain')}
            </Button>
          {/if}
          <Button disabled={!!flow.busy} onclick={() => void flow.checkSignIn()}>
            {#if flow.busy === 'check'}<LoaderCircle class="animate-spin" />{/if}
            {t('addAccount.check')}
          </Button>
        </footer>
      {:else}
        <div class="flex flex-col gap-4 overflow-y-auto p-6">
          <div class="flex items-start gap-3.5">
            <span
              class={cn(
                'grid size-10 shrink-0 place-items-center rounded-full border',
                outcome === 'success'
                  ? 'border-state-done/40 bg-state-done/10 text-state-done'
                  : 'border-state-attention/40 bg-state-attention/10 text-state-attention',
              )}
            >
              {#if outcome === 'success'}<Check class="size-5" strokeWidth={2.5} />{:else}<CircleAlert
                  class="size-5"
                />{/if}
            </span>
            <div class="min-w-0 flex-1">
              <DialogPrimitive.Title class="text-[17px] leading-6 font-semibold text-foreground">
                {#if outcome === 'success'}{t('addAccount.result.signedIn')}
                {:else if outcome === 'identityChanged'}{t('addAccount.result.identityChanged')}
                {:else if outcome === 'mismatch'}{t('addAccount.result.mismatch')}
                {:else}{t('addAccount.result.notSignedIn')}{/if}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description class="mt-0.5 text-[13px] leading-5 text-muted-foreground">
                {#if outcome === 'success'}{t('addAccount.result.signedInBody', {
                    label: step.profile.profile.label,
                  })}
                {:else if outcome === 'identityChanged'}{t('addAccount.result.identityChangedBody')}
                {:else if outcome === 'mismatch'}{t('addAccount.result.mismatchBody')}
                {:else}{t('addAccount.result.notSignedInBody')}{/if}
              </DialogPrimitive.Description>
            </div>
          </div>

          {#if outcome === 'success'}
            <dl
              class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-2 rounded-xl border border-border px-4 py-3 text-[13px]"
            >
              <dt class="text-muted-foreground">{t('addAccount.result.account')}</dt>
              <dd class="flex items-center gap-2 text-foreground">
                <ProfileAvatar
                  label={step.profile.profile.label}
                  color={step.profile.profile.color}
                  size={18}
                />
                {step.profile.profile.label}
              </dd>
              <dt class="text-muted-foreground">{t('addAccount.result.method')}</dt>
              <dd class="flex items-center gap-1.5 text-foreground">
                <KeyRound class="size-3.5 text-muted-foreground" />
                {methodKey
                  ? t(methodKey)
                  : (step.profile.profile.identityPin?.authMethod ?? t('about.unknown'))}
              </dd>
              {#if step.profile.loginExpiresAt !== null}
                <dt class="text-muted-foreground">{t('addAccount.result.expires')}</dt>
                <dd class="text-foreground">{date(step.profile.loginExpiresAt)}</dd>
              {/if}
            </dl>
            {#if step.adopted}
              <p class="text-[12.5px] leading-5 text-muted-foreground">{t('addAccount.adopt.desktop')}</p>
            {/if}
            {#if sameAs}
              <p
                class="flex items-start gap-2 rounded-lg border border-state-attention/35 bg-state-attention/8 px-3 py-2 text-[12.5px] text-body"
              >
                <CircleAlert class="mt-0.5 size-3.5 shrink-0 text-state-attention" />
                {t('addAccount.result.sameAccount', { labels: sameAs })}
              </p>
            {/if}
          {:else if step.profile.message}
            <p
              class="rounded-md border border-border bg-background px-3 py-2 font-mono text-[12px] leading-[1.55] break-words text-body select-text"
            >
              {step.profile.message}
            </p>
          {/if}
          {#if flow.error}
            <p class="text-[12.5px] text-state-error select-text" role="alert">
              {t('addAccount.error', { message: flow.error.message })}
            </p>
          {/if}
        </div>
        <footer class="flex justify-end gap-2 border-t border-border px-6 py-3.5">
          {#if outcome === 'success'}
            <Button onclick={() => flow.finish()}>{t('addAccount.done')}</Button>
          {:else}
            <Button variant="ghost" onclick={() => flow.cancel()}>{t('common.close')}</Button>
            {#if outcome === 'identityChanged'}
              <Button variant="outline" disabled={!!flow.busy} onclick={() => void flow.acceptNewIdentity()}>
                {t('addAccount.result.acceptNew')}
              </Button>
            {/if}
            <Button disabled={!!flow.busy} onclick={() => flow.tryAgain()}>
              <RotateCw />{t('addAccount.tryAgain')}
            </Button>
          {/if}
        </footer>
      {/if}
    </DialogPrimitive.Content>
  </Dialog.Portal>
</Dialog.Root>

<!-- Signing in again to the adopted default login replaces the user's own login too. -->
<AlertDialog.Root
  open={accounts.reloginConfirm !== null}
  onOpenChange={(next) => {
    if (!next) accounts.cancelSignInAgain();
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{t('account.reloginTitle')}</AlertDialog.Title>
      <AlertDialog.Description>{t('account.reloginBody')}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
      <AlertDialog.Action onclick={() => accounts.confirmSignInAgain()}>
        {t('account.reloginConfirm')}
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
