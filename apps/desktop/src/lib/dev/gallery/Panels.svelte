<script lang="ts">
  // DEV ONLY: `ctxm`, `changes` and `work` as drawn, 392 px wide, and the page of `inbox`, for a
  // comparison with the pictures.
  import {
    AccountAvatar,
    Bar,
    Button,
    CardList,
    Checkbox,
    DetailRow,
    FileRow,
    ItemRow,
    KidList,
    KidRow,
    PageBody,
    PanelBody,
    PanelButton,
    ProfileRing,
    StickyFoot,
    Tabs,
    Textarea,
  } from '$lib/components/ui';
  import {
    Branch,
    Clock,
    Minus,
    PanelAgents,
    PanelChanges,
    PanelContext,
    PanelFiles,
    Plus,
  } from '$lib/components/ui/icons';
  import { ACCOUNTS, RINGS } from './colors';

  let tab = $state('loaded');
  let open = $state({
    mcp: true,
    skills: true,
    instructions: false,
    hooks: true,
    agents: false,
    plugins: false,
    session: false,
  });
  let message = $state('Update the README');
  let amend = $state(false);
  const nothing = () => undefined;
  const stage = { label: 'Stage', icon: Plus, onclick: nothing };
</script>

{#snippet buttons(on: string)}
  <span class="flex gap-0.5">
    <PanelButton
      label="Agents"
      icon={PanelAgents}
      on={on === 'agents'}
      mark={on === 'agents' ? 'working' : null}
      onclick={nothing}
    />
    <PanelButton label="Changes" icon={PanelChanges} on={on === 'changes'} onclick={nothing} />
    <PanelButton label="Files" icon={PanelFiles} on={on === 'files'} onclick={nothing} />
    <PanelButton
      label="Context"
      icon={PanelContext}
      on={on === 'context'}
      mark="needsYou"
      onclick={nothing}
    />
  </span>
{/snippet}

<div class="flex flex-wrap gap-6">
  <aside class="flex h-[856px] w-[392px] flex-col border-l border-line surface-side">
    <Bar inset="panel" title="Context"><span class="flex-1"></span>{@render buttons('context')}</Bar>
    <Tabs
      bind:value={tab}
      label="Context"
      items={[
        { value: 'loaded', label: 'Loaded' },
        { value: 'usage', label: 'Usage' },
        { value: 'log', label: 'Log' },
      ]}
    />
    <PanelBody>
      <CardList label="MCP servers" fold bind:open={open.mcp} mark="needsYou">
        <ItemRow
          size="compact"
          mark="done"
          title="issue-tracker"
          source="project"
          selected
          onclick={nothing}
        />
        <DetailRow>
          <div class="grid grid-cols-[72px_minmax(0,1fr)] gap-x-2.5 gap-y-[5px]">
            <span class="text-muted">State</span><span class="text-ok">Connected</span>
            <span class="text-muted">Running</span><span>since 19:40, started in 0.3 s</span>
            <span class="text-muted">Command</span><span class="mono">node server.js, 3 arguments</span>
            <span class="text-muted">Variables</span><span class="mono">TRACKER_TOKEN, TRACKER_URL</span>
          </div>
          <div class="border-t border-line">
            {#each [['search_issues', 'reads', '2 × 0.4 s'], ['create_issue', 'writes', ''], ['comment', 'writes', '']] as [tool, what, time] (tool)}
              <div class="flex min-h-7 items-center gap-2.5 border-b border-line">
                <span class="mono min-w-0 flex-1 truncate">{tool}</span>
                <span class={what === 'writes' ? 'text-attention' : 'text-muted'}>{what}</span>
                <span class="w-16 text-right text-muted tabular-nums">{time}</span>
              </div>
            {/each}
          </div>
          <div class="flex items-center gap-2">
            <Button size="sm">Reconnect</Button>
            <span class="flex-1"></span>
            <Button size="sm" variant="ghost">Turn off here</Button>
          </div>
        </DetailRow>
        <ItemRow size="compact" mark="done" title="browser" source="account" onclick={nothing} />
        <ItemRow
          size="compact"
          mark="needsYou"
          title="database"
          source="account"
          status={{ text: 'Sign in again', tone: 'attention' }}
          onclick={nothing}
        />
        <ItemRow
          size="compact"
          mark="failed"
          title="design-bridge"
          source="plugin ui-kit"
          status={{ text: 'Failed', tone: 'error' }}
          onclick={nothing}
        />
      </CardList>
      <CardList label="Skills" fold bind:open={open.skills}>
        <ItemRow
          size="compact"
          mark="done"
          title="release-notes"
          source="project"
          status={{ text: 'loaded', tone: 'muted' }}
          onclick={nothing}
        />
        <ItemRow
          size="compact"
          mark="done"
          title="triage-plus"
          source="plugin issue-kit"
          status={{ text: 'loaded', tone: 'muted' }}
          onclick={nothing}
        />
        <ItemRow
          size="compact"
          mark="available"
          title="pdf"
          source="account"
          status={{ text: 'available', tone: 'muted' }}
          onclick={nothing}
        />
        <ItemRow
          size="compact"
          mark="available"
          title="code-review"
          source="account"
          status={{ text: 'available', tone: 'muted' }}
          onclick={nothing}
        />
        <ItemRow
          size="compact"
          mark="off"
          title="deploy"
          source="project"
          status={{ text: 'off', tone: 'muted' }}
          onclick={nothing}
        />
      </CardList>
      <CardList label="Instructions" fold bind:open={open.instructions}>
        <ItemRow size="compact" mark="done" title="CLAUDE.md" source="project" onclick={nothing} />
      </CardList>
      <CardList label="Hooks" fold bind:open={open.hooks} mark="failed">
        <ItemRow size="compact" mark="done" title="check-path.ps1" source="PreToolUse" onclick={nothing} />
        <ItemRow
          size="compact"
          mark="failed"
          title="format.ps1"
          source="PostToolUse"
          status={{ text: 'Failed', tone: 'error' }}
          onclick={nothing}
        />
        <ItemRow size="compact" mark="done" title="context.ps1" source="SessionStart" onclick={nothing} />
      </CardList>
    </PanelBody>
  </aside>

  <aside class="flex h-[856px] w-[392px] flex-col border-l border-line surface-side">
    <Bar inset="panel" title="Changes"><span class="flex-1"></span>{@render buttons('changes')}</Bar>
    <div class="flex shrink-0 items-center gap-0.5 pt-2 pr-3.5 pl-[5px]">
      <Button variant="ghost" size="sm" icon={Branch} chevron>main</Button>
      <span class="flex-1"></span>
      <Button variant="ghost" size="sm">Pull</Button>
      <Button size="sm">Push</Button>
    </div>
    <PanelBody>
      <CardList label="Changes">
        {#snippet action()}<Button variant="ghost" size="sm">Stage all</Button>{/snippet}
        <FileRow
          status="M"
          name="session.rs"
          path="crates/runtime/src"
          added={42}
          removed={7}
          action={stage}
          onclick={nothing}
        />
        <FileRow
          status="A"
          name="resize.rs"
          path="crates/runtime/tests"
          added={31}
          action={stage}
          onclick={nothing}
        />
        <FileRow
          status="M"
          name="lib.rs"
          path="crates/pty/src"
          added={10}
          removed={1}
          action={stage}
          onclick={nothing}
        />
      </CardList>
      <CardList label="Staged">
        {#snippet action()}<Button variant="ghost" size="sm">Unstage all</Button>{/snippet}
        <FileRow
          status="M"
          name="README.md"
          added={2}
          removed={2}
          action={{ label: 'Unstage', icon: Minus, onclick: nothing }}
          onclick={nothing}
        />
      </CardList>
      <StickyFoot>
        <CardList label="Commit">
          <div class="px-3.5 py-[11px]">
            <Textarea bind:value={message} bare minHeight={70} aria-label="Message" />
          </div>
          <div class="flex items-center gap-1 py-[5px] pr-[13px] pl-1">
            <Button variant="ghost" size="sm" chevron class="rounded-2xs">
              {#snippet leading()}<ProfileRing initials="Pe" color={RINGS[0]} size={20} />{/snippet}
              Personal
            </Button>
            <span class="flex-1"></span>
            <Checkbox size="sm" bind:checked={amend}>Amend</Checkbox>
          </div>
        </CardList>
        <Button variant="primary" full>Commit</Button>
      </StickyFoot>
    </PanelBody>
  </aside>

  <aside class="flex h-[560px] w-[392px] flex-col border-l border-line surface-side" data-panel="work">
    <Bar inset="panel" title="Agents">
      <Button variant="ghost" size="sm">Stop all</Button>
      <span class="flex-1"></span>{@render buttons('agents')}
    </Bar>
    <PanelBody>
      <CardList label="Working" hint="tokens">
        <ItemRow
          mark="working"
          title="Trace how a session starts"
          detail="Reading lifecycle.rs"
          value="48k"
          hasKids
          onclick={nothing}
        />
        <KidList>
          <KidRow mark="working" title="Read the manifests" value="10k" onclick={nothing} />
          <KidRow mark="working" title="Find the tests" value="6k" last onclick={nothing} />
        </KidList>
        <ItemRow
          mark="working"
          title="Check resize callers"
          detail="Searching for size_for"
          value="31k"
          onclick={nothing}
        />
      </CardList>
      <CardList label="Background">
        <ItemRow mark="working" title="npm run dev" onclick={nothing} />
        <ItemRow icon={Clock} title="Check the build" value="20:15" onclick={nothing} />
      </CardList>
      <CardList label="Finished">
        <ItemRow mark="done" title="Draft the fix" value="33k" onclick={nothing} />
      </CardList>
    </PanelBody>
  </aside>

  <main class="flex h-[560px] w-full flex-col border border-line" data-panel="inbox">
    <PageBody width={720}>
      <h3 class="text-page">Inbox</h3>
      <CardList label="Needs you" density="page">
        {#each [['Run cargo test -p bridge?', 'Review hook responses'], ['Two questions about currency', 'Invoice rounding']] as const as [title, chat] (title)}
          <ItemRow mark="needsYou" {title} detail={chat} onclick={nothing}>
            {#snippet trailing()}<AccountAvatar letter="W" color={ACCOUNTS[1]} size={20} />{/snippet}
          </ItemRow>
        {/each}
      </CardList>
      <CardList label="Running" density="page">
        {#snippet action()}<Button variant="ghost" size="sm">Stop all</Button>{/snippet}
        <ItemRow
          mark="working"
          title="Map the session runtime"
          detail="atlas"
          value="214k"
          hasKids
          onclick={nothing}
        />
        <KidList>
          <KidRow mark="working" title="Trace how a session starts" value="48k" onclick={nothing} />
          <KidRow mark="working" title="Check resize callers" value="31k" last onclick={nothing} />
        </KidList>
        <ItemRow
          mark="working"
          title="Port the tray menu"
          detail="loontail-launcher"
          value="61k"
          onclick={nothing}
        />
        <ItemRow mark="working" title="Nightly audit" detail="billing-api" value="388k" onclick={nothing} />
      </CardList>
    </PageBody>
  </main>
</div>
