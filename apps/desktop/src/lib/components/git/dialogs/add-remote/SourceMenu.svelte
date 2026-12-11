<script lang="ts">
  // What the list of Add a remote shows, beside its search: all the integrations of the repository's
  // Git profile, one of them, or one owner of one, each with how many repositories it has; one whose
  // sign-in ended has an amber mark. Connect an integration is its last row.
  import { Button, CutText, HostAccount, Menu } from '@monolith/design-system';
  import { Layers } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import type { Source } from '$lib/git/addRemote';
  import type { AddRemote } from '$lib/git/addRemote.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';

  interface Props {
    model: AddRemote;
    source: Source;
    onsource: (source: Source) => void;
    onconnect: () => void;
  }

  let { model, source, onsource, onconnect }: Props = $props();
  const t = i18n.t;

  let hosts = $derived(model.hosts?.hosts ?? []);
  let total = $derived(model.all().length);

  const keyOf = (of: Source): string =>
    of.kind === 'host' ? (of.owner === null ? `host:${of.hostId}` : `owner:${of.hostId}:${of.owner}`) : 'all';

  function pick(key: string) {
    if (key === 'all') return onsource({ kind: 'all' });
    const [kind, hostId = '', ...rest] = key.split(':');
    onsource({ kind: 'host', hostId, owner: kind === 'owner' ? rest.join(':') : null });
  }

  let host = $derived(source.kind === 'host' ? model.host(source.hostId) : undefined);
  /** What the button says: the integration or the owner chosen, else all of them. */
  let shown = $derived(
    source.kind === 'host' && host
      ? source.owner !== null
        ? visibleText(source.owner)
        : visibleText(host.login || host.name)
      : t('git.addRemote.allIntegrations'),
  );
  const count = (n: number) => (n > 0 ? String(n) : undefined);
</script>

{#snippet chosen()}
  {#if source.kind === 'host' && host}
    {@const mine = source.owner === null || source.owner.toLowerCase() === host.login.toLowerCase()}
    <HostAccount
      name={source.owner ?? (host.login || host.name)}
      picture={mine ? model.picture(host) : null}
      kind={source.owner === null ? host.kind : null}
      square={!mine}
      size={18}
    />
  {/if}
{/snippet}

<Menu.Root kind="pick">
  <Menu.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        variant="select"
        size="sm"
        icon={source.kind === 'host' && host ? undefined : Layers}
        leading={source.kind === 'host' && host ? chosen : undefined}
        chevron
        class="max-w-pick min-w-0 shrink"
        aria-label={`${t('git.addRemote.sources')}: ${shown}`}
        data-remote-sources
      >
        <CutText text={shown} class="leading-normal" />
      </Button>
    {/snippet}
  </Menu.Trigger>
  <Menu.Content label={t('git.addRemote.sources')} align="end" width={POP_WIDTH.md} maxPicks={10}>
    <Menu.Picks value={keyOf(source)} label={t('git.addRemote.sources')} onchange={pick}>
      <Menu.Pick value="all" icon={Layers} detail={count(total)} beside>
        {t('git.addRemote.allIntegrations')}
      </Menu.Pick>
    </Menu.Picks>
    {#if hosts.length > 0}
      <Menu.Label>
        {t('git.addRemote.integrations', { profile: visibleText(model.hosts?.profile ?? '') })}
      </Menu.Label>
      <Menu.Picks value={keyOf(source)} onchange={pick}>
        {#each hosts as one (one.hostId)}
          {@const counts = model.counts(one.hostId)}
          {@const owners = one.access === 'ready' ? model.owners(one) : []}
          {#snippet account()}
            <HostAccount
              name={one.login || one.name}
              picture={model.picture(one)}
              kind={one.kind}
              size={22}
            />
          {/snippet}
          <Menu.Pick
            value={`host:${one.hostId}`}
            leading={account}
            detail={one.access === 'signedOut'
              ? t('git.addRemote.expired')
              : t('git.addRemote.hostLine', { host: one.name, address: visibleText(one.address) })}
            mark={one.access === 'signedOut' ? 'needsYou' : one.access === 'gitOnly' ? 'off' : undefined}
            markLabel={one.access === 'signedOut'
              ? t('git.addRemote.expired')
              : one.access === 'gitOnly'
                ? t('git.addRemote.gitOnly')
                : undefined}
          >
            {visibleText(one.login || one.name)}
          </Menu.Pick>
          {#if owners.length > 1}
            {#each owners as owner (owner)}
              {@const mine = owner.toLowerCase() === one.login.toLowerCase()}
              {#snippet face()}
                <span class="flex pl-[calc(var(--spacing)*5+var(--space-icon))]">
                  <HostAccount
                    name={owner}
                    picture={mine ? model.picture(one) : null}
                    square={!mine}
                    size={18}
                  />
                </span>
              {/snippet}
              <Menu.Pick
                value={`owner:${one.hostId}:${owner}`}
                leading={face}
                detail={count(counts[owner.toLowerCase()] ?? 0)}
                beside
              >
                {visibleText(owner)}
              </Menu.Pick>
            {/each}
          {/if}
        {/each}
      </Menu.Picks>
    {/if}
    <Menu.Add onselect={onconnect}>{t('git.addRemote.connect')}</Menu.Add>
  </Menu.Content>
</Menu.Root>
