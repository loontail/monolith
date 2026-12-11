<script lang="ts">
  // Link an AI account: a name, its icon and colour, labels over them, and the
  // CLI's own sign-in. The account exists once that worked; Cancel, Esc and a closed window leave
  // nothing.
  import { tick, untrack } from 'svelte';
  import { accountLetter, AGENT, MAX_LABEL, PROGRAM } from '$lib/accounts/names';
  import { programOf } from '$lib/accounts/program';
  import {
    AccountAvatar,
    Button,
    CardList,
    ChoiceTiles,
    Dialog,
    Field,
    Input,
    MarkEdit,
    SettingRow,
    Spinner,
  } from '@monolith/design-system';
  import { Sparkle } from '@monolith/design-system/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { LabelProblem } from '$lib/accounts/names';
  import { accounts, cli, link } from '$lib/stores';
  import { programPage } from './program';
  import SignInConsole from './SignInConsole.svelte';
  import SignInSteps from './SignInSteps.svelte';

  const t = i18n.t;

  let open = $derived(link.kind === 'link');
  let form = $derived(link.state === 'form');
  let program = $derived(programOf(cli.info));
  let looking = $derived(form && (program.state === 'unknown' || cli.loading) && cli.error === null);
  let usable = $derived(!looking && program.state !== 'missing' && program.state !== 'old');

  let field = $state<HTMLInputElement | null>(null);
  /** The user left the field or tried to go on: from then on what is wrong with it is said. */
  let touched = $state(false);

  const PROBLEM: Readonly<Record<LabelProblem, MessageKey>> = {
    empty: 'account.label.empty',
    tooLong: 'account.label.tooLong',
    unprintable: 'account.label.unprintable',
    taken: 'account.label.taken',
  };
  let problem = $derived(link.problem);
  let said = $derived(
    problem !== null && (touched || problem === 'taken') ? t(PROBLEM[problem], { max: MAX_LABEL }) : null,
  );

  // The form opens on the name, selected; the program is looked up anew, it may be there by now.
  $effect(() => {
    if (!open) return;
    untrack(() => {
      touched = false;
      void cli.load();
    });
  });
  $effect(() => {
    if (!open || !form || looking) return;
    void tick().then(() => field?.select());
  });

  function signIn(): void {
    touched = true;
    if (usable && problem === null) void link.signIn();
  }
</script>

<Dialog
  {open}
  title={t('link.account.title')}
  size={link.state === 'console' ? 'terminal' : 'md'}
  steady
  onclose={(reason) => {
    // A click outside is no answer while the CLI signs in.
    if (reason !== 'outside' || !link.running) link.cancel();
  }}
  data-link-account
  data-measure="link-dialog"
>
  {#if link.state === 'console'}
    <SignInConsole />
  {:else}
    <ChoiceTiles
      label={t('link.account.agent')}
      value="claude"
      items={[{ value: 'claude', label: AGENT, icon: Sparkle, disabled: !form }]}
      onchange={() => undefined}
      data-measure="link-tiles"
    />
    {#if !form}
      <CardList density="settings" data-measure="link-card"><SignInSteps /></CardList>
    {:else if looking}
      <CardList density="settings" data-measure="link-card">
        <SettingRow label={t('link.account.looking', { program: PROGRAM })} data-link-program="looking">
          <Spinner size={16} />
        </SettingRow>
      </CardList>
    {:else if program.state === 'missing' || program.state === 'old'}
      <CardList density="settings" data-measure="link-card">
        <SettingRow
          tone="attention"
          label={program.state === 'old'
            ? t('link.account.tooOld', {
                program: PROGRAM,
                version: program.version,
                required: program.required,
              })
            : t('account.programMissing', { program: PROGRAM })}
          data-link-program={program.state}
        >
          <Button size="sm" onclick={() => void programPage()}>
            {t(program.state === 'old' ? 'link.account.update' : 'link.account.install')}
          </Button>
        </SettingRow>
      </CardList>
    {:else}
      <Field label={t('link.account.name')} error={said}>
        {#snippet children({ id, describedby, invalid })}
          <Input
            bind:ref={field}
            bind:value={() => link.label, (label) => link.edit(label)}
            {id}
            {invalid}
            spellcheck={false}
            aria-describedby={describedby}
            onblur={() => (touched = true)}
            onkeydown={(event) => {
              if (event.key !== 'Enter' || event.isComposing) return;
              event.preventDefault();
              signIn();
            }}
            data-link-name
            data-measure="link-name"
          />
        {/snippet}
      </Field>
      <!-- The look it is linked in: its mark, changed at its pencil. The pencil stands 5 px past the
           mark's corner; the body's own room under it is for a ring only. 44 px, as every mark with
           that pencil: on a smaller one its 22 hide the mark. -->
      <div class="grid justify-items-start gap-1.5 pb-pen-out" data-link-look>
        <span class="text-label font-medium text-muted">{t('mark.glyphs')}</span>
        <MarkEdit
          label={t('mark.editor.changeOf', { name: link.label.trim() || t('mark.glyphs') })}
          editor={{
            kind: 'account',
            name: link.label.trim(),
            value: {
              color: link.look.color,
              glyph: link.look.glyph,
              emoji: link.look.emoji ?? null,
              letters: link.look.letters ?? null,
            },
            made: accountLetter(link.label),
            used: accounts.live
              .filter((v) => !v.removed)
              .map((v) => ({ color: v.profile.color, name: v.profile.label })),
            onsave: (look) => {
              link.restyle({
                color: look.color ?? link.look.color,
                glyph: look.glyph,
                emoji: look.emoji,
                letters: look.letters,
              });
              return null;
            },
          }}
        >
          {#snippet mark()}
            <AccountAvatar
              letter={accountLetter(link.label)}
              color={link.look.color}
              glyph={link.look.glyph}
              emoji={link.look.emoji}
              letters={link.look.letters}
              size={44}
            />
          {/snippet}
        </MarkEdit>
      </div>
    {/if}
  {/if}
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={() => link.cancel()}>{t('common.cancel')}</Button>
    {#if form}
      <!-- What is wrong with the name is said under it once the user left it; until then, here. -->
      <Button
        variant="primary"
        hint="Enter"
        why={usable && problem !== null && said === null
          ? t(PROBLEM[problem], { max: MAX_LABEL })
          : undefined}
        disabled={!usable || problem !== null}
        onclick={signIn}
        data-link-sign-in
      >
        {t('link.account.signIn')}
      </Button>
    {/if}
  {/snippet}
</Dialog>
