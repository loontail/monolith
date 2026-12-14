<script lang="ts">
  // DEV ONLY: states, notices, strips, questions and decisions. `gite`, `limit`, `weba` and `dec` as
  // drawn.
  import {
    Button,
    CardList,
    CodeText,
    DecisionBox,
    DecisionFrame,
    EmptyState,
    ErrorState,
    LoadingState,
    Notice,
    NoticeCard,
    QuestionStrip,
    StatusCard,
    Strip,
  } from '@monolith/design-system';
  import {
    Ban,
    Check,
    CircleCheck,
    Clock,
    Download,
    GitBranch,
    Shield,
    Video,
  } from '@monolith/design-system/icons';
  import { LONG } from './long';

  let remember = $state(false);
  const nothing = () => undefined;
</script>

<div class="flex h-[300px] flex-col border border-line">
  <ErrorState
    data-measure="state-page"
    scale="page"
    title="Git cannot read this folder"
    text="C:\src\atlas belongs to another Windows user, so Git refuses to work in it."
    actions={[
      { label: 'Trust this folder', onclick: nothing },
      { label: 'Try again', onclick: nothing },
    ]}
  />
</div>
<div class="grid grid-cols-2 gap-4">
  <div class="flex h-[220px] flex-col border border-line">
    <ErrorState
      scale="page"
      title="This page did not load"
      text="The server did not answer"
      details="net::ERR_CONNECTION_TIMED_OUT (0x80072EE2) while connecting to 127.0.0.1:5173"
      actions={[{ label: 'Reload', onclick: nothing }]}
    />
  </div>
  <div class="flex h-[220px] flex-col border border-line">
    <LoadingState scale="page" text="Looking for a repository in C:\src\atlas" />
  </div>
</div>
<!-- A file's tab where it cannot show the file (viewers/CannotShow.svelte): which limit, then Explorer. -->
<div class="grid grid-cols-2 gap-4">
  <div class="flex h-[220px] flex-col border border-line">
    <EmptyState
      scale="page"
      title="bracket.FCStd"
      text="Monolith cannot draw CAD models such as STEP, IGES, BREP and FreeCAD files."
      actions={[
        { label: 'Show in Explorer', onclick: nothing },
        { label: 'Show bytes', onclick: nothing },
      ]}
    />
  </div>
  <div class="flex h-[220px] flex-col border border-line">
    <ErrorState
      scale="page"
      text="This file could not be read."
      actions={[
        { label: 'Show in Explorer', onclick: nothing },
        { label: 'Try again', onclick: nothing },
      ]}
    />
  </div>
</div>
<div class="grid max-w-[392px] gap-3 surface-ground">
  <EmptyState
    title="No repository"
    text="This folder is not a Git repository."
    actions={[
      { label: 'Create repository', onclick: nothing },
      { label: 'Clone into this folder', onclick: nothing },
    ]}
    data-measure="state-panel"
  />
  <ErrorState
    title="This chat did not load"
    text="The transcript could not be read"
    actions={[{ label: 'Try again', busy: true, onclick: nothing }]}
  />
  <LoadingState text="Reading the folder" />
  <CardList label="Rows">
    <EmptyState scale="row" text="No changes" />
    <LoadingState scale="row" />
    <ErrorState
      scale="row"
      text="The stash could not be read, the index is locked"
      actions={[{ label: 'Try again', onclick: nothing }]}
    />
  </CardList>
</div>

<Notice icon={Clock} data-measure="notice">Limit reached until 21:00</Notice>
<Notice icon={GitBranch} tone="attention" action={{ label: 'Continue', onclick: nothing }} onclose={nothing}>
  Rebasing <CodeText>task/usage-ring</CodeText> onto main, stopped at a commit with a subject that is so long that
  it wraps
</Notice>
<div class="grid w-[256px] gap-1.5">
  <NoticeCard
    icon={Check}
    action={{ label: 'Undo', onclick: nothing }}
    onclose={nothing}
    data-measure="notice-card"
  >
    Archived “Fix flaky migration”
  </NoticeCard>
  <NoticeCard icon={Ban} tone="error" onclose={nothing}>
    The branch could not be created: there is already a branch with this name
  </NoticeCard>
</div>
<div class="grid grid-cols-2 items-start gap-3">
  <StatusCard
    title="Pushing to origin/main"
    figure="87%"
    progress={87}
    closeLabel="Cancel"
    onclose={nothing}
    data-measure="status-card"
  >
    Resolving deltas
  </StatusCard>
  <StatusCard icon={Ban} tone="error" role="alert" title="Pushing to origin/main failed" onclose={nothing}>
    origin/main has commits you do not have.
    {#snippet actions()}
      <Button variant="quiet" size="sm" onclick={nothing}>Pull</Button>
      <Button variant="ghost" size="sm" onclick={nothing}>Show output</Button>
    {/snippet}
  </StatusCard>
  <StatusCard icon={GitBranch} tone="attention" title="Rebasing task/git-hunks onto main">
    Stopped at “Commit box keeps the draft” · 2 conflicts
    {#snippet actions()}
      <Button variant="quiet" size="sm" onclick={nothing}>Continue</Button>
      <Button variant="ghost" size="sm" onclick={nothing}>Skip</Button>
      <Button variant="ghost" size="sm" onclick={nothing}>Abort</Button>
    {/snippet}
  </StatusCard>
  <StatusCard icon={CircleCheck} tone="ok" title="Pushed 2 commits to origin/main" onclose={nothing} />
</div>

<div class="border-x border-t border-line">
  <QuestionStrip icon={Video} tone="attention" bind:remember data-measure="strip">
    <span><span class="font-semibold">localhost:5173</span> wants to use your camera</span>
    {#snippet actions(gate)}
      <Button size="strip">Block</Button>
      <Button size="strip" variant="primary" disabled={!gate.armed}>Allow</Button>
    {/snippet}
  </QuestionStrip>
  <QuestionStrip icon={Shield} tone="attention">
    <span class="font-semibold">setup.exe</span><span class="text-muted">18 MB from example.org</span><span
      class="text-attention"
    >
      It can run a program on this computer
    </span>
    {#snippet actions(gate)}
      <Button size="strip" variant="ghost" disabled={!gate.armed}>Save anyway</Button>
      <Button size="strip">Cancel</Button>
    {/snippet}
  </QuestionStrip>
  <QuestionStrip icon={Download} progress={0.4}>
    <span class="font-semibold">trace.zip</span><span class="text-muted">1.2 of 2.4 MB</span>
    {#snippet actions()}<Button size="strip" variant="ghost">Cancel</Button>{/snippet}
  </QuestionStrip>
  <Strip icon={Check} tone="ok" onclose={nothing}>
    <span class="font-semibold">trace.zip</span><span class="text-muted">saved to Downloads</span>
    {#snippet actions()}<Button size="strip">Show in folder</Button>{/snippet}
  </Strip>
</div>

<!-- Beside a chat a page is as narrow as this; so is a panel. -->
<div class="grid w-[360px] gap-3" data-narrow>
  <div class="border-x border-t border-line">
    <QuestionStrip icon={Video} tone="attention" bind:remember data-measure="strip-narrow">
      <span><span class="font-semibold">localhost:5173</span> wants to use your camera</span>
      {#snippet actions(gate)}
        <Button size="strip">Block</Button>
        <Button size="strip" variant="primary" disabled={!gate.armed}>Allow</Button>
      {/snippet}
    </QuestionStrip>
    <QuestionStrip icon={Shield} tone="attention" progress={0.4} data-measure="strip-narrow">
      <span class="font-semibold">setup.exe</span><span class="text-muted">18 MB from example.org</span><span
        class="text-attention"
      >
        It can run a program on this computer
      </span>
      {#snippet actions(gate)}
        <Button size="strip" variant="ghost" disabled={!gate.armed}>Save anyway</Button>
        <Button size="strip">Cancel</Button>
      {/snippet}
    </QuestionStrip>
    <Strip icon={Check} tone="ok" onclose={nothing} data-measure="strip-narrow">
      <span class="font-semibold">trace.zip</span><span class="text-muted">saved to Downloads</span>
      {#snippet actions()}<Button size="strip">Show in folder</Button>{/snippet}
    </Strip>
  </div>
  <Notice icon={GitBranch} tone="attention" data-measure="notice-narrow">
    Rebasing <CodeText>task/usage-ring</CodeText> onto main
    {#snippet actions()}
      <Button variant="ghost" size="sm">Abort</Button>
      <Button variant="ghost" size="sm">Skip</Button>
      <Button size="sm">Continue</Button>
    {/snippet}
  </Notice>
</div>

<DecisionFrame title="Run this command?" context="atlas" class="max-w-[700px]" data-measure="decision">
  <DecisionBox>cargo test -p bridge -- --nocapture</DecisionBox>
  {#snippet actions()}
    <Button variant="primary" hint="Ctrl Enter">Allow once</Button>
    <Button>Always allow…</Button>
    <span class="flex-1"></span>
    <Button variant="danger">Deny</Button>
  {/snippet}
</DecisionFrame>
<DecisionFrame title="Approve this plan?" tone="plain" class="max-w-[700px]">
  <DecisionBox mono={false}>1. Clamp the size. 2. Keep the last one. 3. Cover both with a test.</DecisionBox>
  {#snippet actions()}<Button variant="primary">Approve</Button>{/snippet}
</DecisionFrame>

<!-- Words without a place to break: they stay inside. -->
<div class="grid max-w-[392px] gap-3" data-narrow>
  <div class="flex h-[220px] flex-col border border-line">
    <ErrorState
      scale="page"
      title={LONG}
      text={LONG}
      details={LONG}
      actions={[
        { label: 'Trust this folder', onclick: nothing },
        { label: 'Try again', onclick: nothing },
      ]}
    />
  </div>
  <div class="flex h-[160px] flex-col border border-line">
    <LoadingState scale="page" text="Looking for a repository in {LONG}" />
  </div>
  <div class="border border-line">
    <EmptyState title={LONG} text={LONG} actions={[{ label: 'Open folder', onclick: nothing }]} />
    <LoadingState text={LONG} />
  </div>
  <CardList label={LONG}>
    <EmptyState scale="row" text={LONG} />
    <LoadingState scale="row" text={LONG} />
    <ErrorState scale="row" text={LONG} actions={[{ label: 'Try again', onclick: nothing }]} />
  </CardList>
  <Notice icon={Ban} action={{ label: 'Undo', onclick: nothing }} onclose={nothing}>{LONG}</Notice>
  <NoticeCard icon={Ban} tone="error" action={{ label: 'Undo', onclick: nothing }} onclose={nothing}>
    {LONG}
  </NoticeCard>
  <QuestionStrip icon={Shield} tone="attention">
    <span class="font-semibold">{LONG}</span><span class="text-muted">18 MB from example.org</span>
    {#snippet actions()}<Button size="strip">Cancel</Button>{/snippet}
  </QuestionStrip>
  <DecisionFrame title={LONG} context={LONG}>
    <DecisionBox>{LONG}</DecisionBox>
    <DecisionBox mono={false}>{LONG}</DecisionBox>
    {#snippet actions()}
      <Button variant="primary" hint="Ctrl Enter">Allow once</Button>
      <Button>Always allow…</Button>
      <span class="flex-1"></span>
      <Button variant="danger">Deny</Button>
    {/snippet}
  </DecisionFrame>
</div>
