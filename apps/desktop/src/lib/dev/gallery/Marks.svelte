<script lang="ts">
  // DEV ONLY: who is who, and what is going on, on every surface.
  import {
    AccountAvatar,
    AvatarRing,
    BrandMark,
    BrowserProfileMark,
    CountBadge,
    HostLogo,
    IconBadge,
    ProfileRing,
    ProjectMark,
    RefPill,
    StateMark,
    StatusLetter,
    StepDots,
    Tag,
    type AccountAvatarProps,
    type AvatarRingState,
    type BrowserProfileMarkProps,
    type FileStatus,
    type MarkState,
    type ProfileRingProps,
    type ProjectMarkProps,
    type RefPillProps,
  } from '@monolith/design-system';
  import { AVATAR_COLORS, MARK_GLYPHS, RING_COLORS } from '@monolith/design-system/identity';
  import { ArrowRight } from '@monolith/design-system/icons';
  import { PROJECT_COLORS } from '$lib/projects/look';
  import { ACCOUNTS, RINGS } from './colors';
  import Row from './Row.svelte';

  const STATES: readonly MarkState[] = [
    'working',
    'needsYou',
    'result',
    'done',
    'failed',
    'stopped',
    'available',
    'off',
    'none',
  ];
  const SURFACES = [
    { name: 'ground', cls: 'surface-ground' },
    { name: 'side', cls: 'surface-side' },
    { name: 'card', cls: 'surface-card' },
    { name: 'selected', cls: 'bg-selected' },
  ];
  const AVATARS: readonly NonNullable<AccountAvatarProps['size']>[] = [16, 18, 20, 22, 26, 28, 34, 44];
  const RING_SIZES: readonly NonNullable<ProfileRingProps['size']>[] = [18, 20, 22, 24, 28, 44];
  const PICTURE_SIZES: readonly NonNullable<ProfileRingProps['size']>[] = [16, 18, 20, 22, 24, 28, 44];
  /** E-mails and the colours their pictures are made in: three profiles, two authors (their own hue). */
  const PICTURES: readonly (readonly [string, string | null])[] = [
    ['sam@home.example', RINGS[0]],
    ['s.reed@work.example', RINGS[1]],
    ['sreed@oss.example', RINGS[2]],
    ['k.kim@work.example', null],
    ['l.ortiz@oss.example', null],
  ];
  /** Authors who are none of the profiles: their pictures and rings in the hues of their addresses. */
  const AUTHORS = [
    'alex.morgan@example.com',
    'priya@shah.example',
    'mateo@example.org',
    'build-bot@ci.example',
    'yuki@tanaka.example',
    'lena.fischer@example.com',
    'omar@example.net',
    'chloe@example.fr',
    'ivan.petrov@example.com',
    'ana@souza.example',
    'noah@becker.example',
    'mei.lin@example.com',
  ];
  const PROFILE_SIZES: readonly NonNullable<BrowserProfileMarkProps['size']>[] = [18, 20, 24];
  const PAIRS = [
    ...['MW', 'OQ', 'IL', 'Wm', 'ÆŒ', 'МШ', 'ЖШ', 'ЩЩ'],
    ...['ЮФ', 'ИІ', 'ЉЊ', 'ΩΨ', '王明', '한국', 'شم'],
  ];
  const PROJECT_SIZES: readonly NonNullable<ProjectMarkProps['size']>[] = [16, 20, 24, 28, 32, 40];
  const PROJECT_BADGES: readonly NonNullable<ProjectMarkProps['badge']>[] = [
    'needsYou',
    'failed',
    'working',
    'result',
  ];
  const RING_STATES: readonly AvatarRingState[] = ['none', 'working', 'needsYou', 'failed'];
  const HOSTS = ['github', 'gitlab'] as const;
  const LETTERS: readonly FileStatus[] = ['M', 'T', 'A', '?', 'D', 'R', 'C', '!'];
  const REFS: readonly RefPillProps['kind'][] = ['head', 'local', 'worktree', 'remote', 'tag'];
</script>

<Row name="states">
  {#each SURFACES as surface (surface.name)}
    <span class="flex items-center gap-1.5 rounded-sm px-2 py-1.5 {surface.cls}">
      {#each STATES as state (state)}
        <StateMark {state} data-measure="mark-{state}" />
      {/each}
    </span>
  {/each}
</Row>
<Row name="badge, large">
  <StateMark state="working" size="badge" data-measure="mark-badge-working" />
  <StateMark state="needsYou" size="badge" data-measure="mark-badge-dot" />
  <StateMark state="working" size="lg" data-measure="mark-lg" />
  <StateMark state="failed" label="Interrupted: Monolith closed during its turn" />
</Row>

<Row name="accounts">
  {#each AVATARS as size, i (size)}
    <AccountAvatar letter="P" color={AVATAR_COLORS[i] ?? ACCOUNTS[0]} {size} data-measure="avatar-{size}" />
  {/each}
  <AccountAvatar letter="W" color={ACCOUNTS[1]} label="Claude Work" />
  <AccountAvatar letter="?" color="nonsense" label="A colour that is none" />
</Row>
<Row name="accounts, signs">
  {#each MARK_GLYPHS.slice(0, 16) as glyph, i (glyph)}
    <AccountAvatar
      letter="P"
      {glyph}
      color={AVATAR_COLORS[i % AVATAR_COLORS.length] ?? ACCOUNTS[0]}
      size={26}
    />
  {/each}
</Row>
<Row name="accounts, signs, 16">
  {#each MARK_GLYPHS.slice(0, 16) as glyph, i (glyph)}
    <AccountAvatar
      letter="P"
      {glyph}
      color={AVATAR_COLORS[i % AVATAR_COLORS.length] ?? ACCOUNTS[0]}
      size={16}
    />
  {/each}
</Row>
<Row name="projects">
  {#each PROJECT_SIZES as size (size)}
    <ProjectMark
      glyph="map"
      letters="AT"
      color={PROJECT_COLORS[1] ?? null}
      {size}
      data-measure="project-{size}"
    />
  {/each}
  {#each PROJECT_SIZES as size (size)}
    <ProjectMark glyph="initial" letters="BA" color={PROJECT_COLORS[5] ?? null} {size} />
  {/each}
  <ProjectMark glyph="initial" letters="DS" color={null} size={32} label="No colour" />
</Row>
<Row name="projects, signs">
  {#each MARK_GLYPHS.slice(1, 25) as glyph, i (glyph)}
    <ProjectMark {glyph} letters="P" color={PROJECT_COLORS[i % PROJECT_COLORS.length] ?? null} size={24} />
  {/each}
</Row>
<Row name="emoji, 3D at every size">
  {#each [16, 18, 20, 24, 26, 28, 44] as const as size, i (size)}
    <AccountAvatar letter="P" color={AVATAR_COLORS[i] ?? ACCOUNTS[0]} emoji="fox" {size} />
  {/each}
  <ProjectMark glyph="initial" letters="A" color={PROJECT_COLORS[2] ?? null} emoji="rocket" size={28} />
  <ProjectMark
    glyph="initial"
    letters="A"
    color={PROJECT_COLORS[4] ?? null}
    emoji="waving_hand-medium"
    size={44}
  />
</Row>
<Row name="projects, marks">
  {#each PROJECT_BADGES as badge, i (badge)}
    <ProjectMark
      glyph="initial"
      letters="AT"
      color={PROJECT_COLORS[i + 2] ?? null}
      size={32}
      {badge}
      data-measure="project-badge-{badge}"
    />
  {/each}
  <ProjectMark glyph="rocket" letters="LL" color={PROJECT_COLORS[8] ?? null} size={20} badge="working" />
</Row>
<Row name="account rings">
  {#each RING_STATES as state, i (state)}
    <AvatarRing {state} label={state} data-measure="avatar-ring-{state}">
      <AccountAvatar letter="W" color={AVATAR_COLORS[i] ?? ACCOUNTS[0]} size={16} />
    </AvatarRing>
  {/each}
</Row>
<Row name="Git profiles">
  {#each RING_SIZES as size, i (size)}
    <ProfileRing initials="Pe" color={RING_COLORS[i] ?? RINGS[0]} {size} data-measure="ring-{size}" />
  {/each}
  <ProfileRing initials="OS" color={RINGS[2]} size={28} label="Open source" />
  <ProfileRing initials="MW" color={RINGS[3]} size={18} label="Two wide letters" />
</Row>
<!-- The pictures e-mails make: three profiles and two authors, at every size. -->
{#each PICTURES as [email, color] (email)}
  <Row name="pictures, {email.split('@')[0]}">
    {#each PICTURE_SIZES as size (size)}
      <ProfileRing initials="Pe" color={color ?? ''} picture={email} author={color ? null : email} {size} />
    {/each}
  </Row>
{/each}
<Row name="browser profiles">
  {#each PROFILE_SIZES as size (size)}
    <BrowserProfileMark label="Personal" color={RINGS[0]} {size} data-measure="browser-mark-{size}" />
  {/each}
  {#each RING_COLORS as color, i (color)}
    <BrowserProfileMark
      label={['Default', 'Work', 'Open source', 'МШ', '王明', '', 'i', 'q'][i] ?? '?'}
      {color}
    />
  {/each}
  <BrowserProfileMark label="Work" color={RINGS[1]} size={18} alone />
  <BrowserProfileMark label="A colour that is none" color="nonsense" size={24} alone />
</Row>
<Row name="browser profiles, signs">
  {#each MARK_GLYPHS.slice(0, 16) as glyph, i (glyph)}
    <BrowserProfileMark
      label="Personal"
      {glyph}
      color={RING_COLORS[i % RING_COLORS.length] ?? RINGS[0]}
      size={24}
    />
  {/each}
</Row>
<!-- Letters of every width stay in their ring. -->
{#each [18, 20, 24, 44] as const as size (size)}
  <Row name="letters, {size}">
    {#each PAIRS as pair, i (pair)}
      <ProfileRing initials={pair} color={RING_COLORS[i % RING_COLORS.length] ?? RINGS[0]} {size} />
    {/each}
  </Row>
{/each}
<Row name="authors">
  {#each AUTHORS as email (email)}<ProfileRing initials="?" color="" author={email} />{/each}
</Row>
<Row name="hosts">
  {#each HOSTS as kind (kind)}<HostLogo {kind} data-measure="host-16" />{/each}
  <HostLogo kind="gitlab" size={18} label="GitLab" data-measure="host-18" />
</Row>
<Row name="between two">
  <AccountAvatar letter="W" color={ACCOUNTS[1]} size={34} />
  <IconBadge icon={ArrowRight} data-measure="icon-badge" />
  <AccountAvatar letter="P" color={ACCOUNTS[0]} size={34} />
  <IconBadge icon={ArrowRight} label="Continues in" />
</Row>
<Row name="Inbox count">
  <CountBadge value={2} label="2 chats need you" data-measure="count" />
  <CountBadge value={12} label="12 chats need you" />
  <CountBadge value={120} label="120 chats need you" />
  <CountBadge value={0} label="No chat needs you" />
</Row>
<Row name="refs">
  {#each REFS as kind (kind)}<RefPill
      {kind}
      name={kind === 'tag' ? 'v0.4.0' : kind}
      data-measure="ref"
    />{/each}
  <RefPill kind="local" name="task/a-branch-with-a-long-name" data-measure="ref-cut" />
  <RefPill kind="head" name="HEAD" detached />
</Row>
<Row name="refs where they are">
  <RefPill
    kind="head"
    name="main"
    current
    places={{ local: true, remote: true }}
    tip="In sync with origin/main"
  />
  <RefPill kind="head" name="main" current places={{ local: true }} tip="2 to push to origin/main" />
  <RefPill kind="remote" name="main" places={{ remote: true }} tip="origin/main" />
  <RefPill kind="local" name="task/usage-ring" places={{ local: true, remote: true }} />
  <RefPill kind="worktree" name="task/git-hunks" places={{ local: true, worktree: true }} />
  <RefPill kind="remote" name="fix/flaky-migration" places={{ remote: true }} />
</Row>
<Row name="tags">
  <Tag text="runs a program" tone="attention" data-measure="tag" />
  <Tag text="parent folder" />
  <Tag text="blocks chats" tone="error" />
</Row>
<Row name="steps">
  <StepDots done={[true, false, false]} current={1} label="Question 2 of 3" />
  <StepDots done={[true, true]} current={1} label="Question 2 of 2" />
</Row>
<Row name="Git letters">
  {#each LETTERS as status (status)}
    <StatusLetter {status} from={status === 'R' ? 'old.rs' : undefined} to="new.rs" data-measure="status" />
  {/each}
</Row>
<Row name="product mark">
  <BrandMark />
  <BrandMark size={46} />
</Row>
