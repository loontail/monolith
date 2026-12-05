// The screens of the approved reference, by the names of their pictures: what the redesign is
// accepted against. The flags here open a screen's chat, tabs and
// panel; the areas that draw it add their parts with `ref('<id>', ...)` in their own files (lib.mjs).
// The side by side page (compare.mjs) says which screens no area has taken over.

/** The window the pictures show, without the one pixel of border around it. */
export const WINDOW = { width: 1440, height: 900 };
/**
 * What the clock reads in them, the day too, so that a scene says the same on any day: "until
 * 21:00" and "20:15" are ahead of it, the week's "Resets on Friday" is within six days of the
 * Tuesday, "Signed in until Dec 24" more than ten days ahead.
 */
export const CLOCK = { year: 2026, month: 11, day: 24, hours: 19, minutes: 30 };

// ---- What the window shows in them: flags of the dev mocks, besides `ref` ----

/** A chat, and the Git tab of its project beside it in the strip. */
const chat = (id) => `open:${id},tabs:git=atlas+chat`;
const WORKING = chat('working');
const DONE = chat('done');
const LIMIT = chat('limit');
const GIT = 'open:working,tabs:git=atlas,column:changes';
const SESSION_RS = 'file=atlas/crates/runtime/src/session.rs';
const FILE = `open:working,tabs:git=atlas+${SESSION_RS}`;
const page = (address) => `open:done,tabs:git=atlas+browser${address ? `=${address}` : ''}`;
/** The Settings window over the working chat. */
const settings = (section) => `${WORKING},panel:agents,settings:${section}`;

/** Section of the reference, then its screens: [id, name, flags]. */
const SECTIONS = {
  'Shell and tabs': [
    ['plus', 'The + menu', `${DONE},plus:root`],
    ['plusf', 'The + menu, File', `${DONE},plus:file`],
    // The project's repositories only, where it has several (never other projects).
    ['plusg', 'The + menu, Git', `${DONE},git-repos,plus:git`],
    [
      'tabs',
      'Several tabs',
      // The project's tabs only, Git on screen: Git of another project would bring that project's.
      `open:working,tabs:git=atlas+${SESSION_RS}+file=atlas/README.md+browser=localhost:5173+git=atlas`,
    ],
    ['bare', 'Side bar hidden, no panel', `${DONE},bare`],
    ['inbox', 'Inbox', 'open:working,tabs:git=atlas+inbox'],
    ['term', 'Terminal', `${DONE},panel:files,terminal`],
  ],
  Chat: [
    ['new', 'New chat', 'open:working,tabs:git=atlas+new=atlas,column:files'],
    ['work', 'Agents at work', `${WORKING},panel:agents`],
    ['dec', 'Permission request', `${chat('decide')},panel:changes`],
    ['limit', 'Limit reached', `${LIMIT},panel:context=loaded`],
    ['acc', 'Account menu', LIMIT],
    ['cont', 'Continue in another account', LIMIT],
    ['moved', 'After the move', LIMIT],
  ],
  'Agents panel': [['one', 'One agent', `${WORKING},agent:working-trace`]],
  'Changes panel': [
    ['changes', 'Changes', `${DONE},panel:changes`],
    ['chd', 'Changes with a diff', `${FILE},panel:changes`],
    ['chr', 'Several repositories', `${DONE},panel:changes`],
    ['ch1', 'One repository', `${DONE},panel:changes`],
  ],
  'Files and Context panels': [
    ['files', 'Files', `${DONE},panel:files`],
    ['file', 'A file', `${FILE},panel:files`],
    ['ctx', 'Loaded', `${DONE},panel:context=loaded`],
    ['ctxm', 'An MCP server', `${DONE},panel:context=loaded`],
    ['ctxe', 'A failed server', `${DONE},panel:context=loaded`],
    ['ctxu', 'Usage', `${DONE},panel:context`],
    ['ctxl', 'Log', `${DONE},panel:context=log`],
  ],
  'Git tab': [
    ['git', 'Graph and changes', GIT],
    ['git1', 'One repository', GIT],
    ['gits', 'Choosing a repository', GIT],
    ['gitr', 'Another repository', GIT],
    ['gitc', 'A commit', GIT],
    ['gitd', 'A diff', GIT],
    ['gitst', 'Everything staged', GIT],
    ['gite0', 'No changes', GIT],
    ['gitm', 'Git profile of a commit', GIT],
    ['gitl', 'No remote', GIT],
    ['git0', 'No repository', GIT],
    ['gite', 'Git cannot read the folder', GIT],
    ['gitw', 'Looking for a repository', GIT],
  ],
  Browser: [
    ['web0', 'Empty tab', page('')],
    ['webq', 'First search', page('')],
    ['web', 'A page', page('localhost:5173')],
    ['webs', 'Beside the chat', `${page('localhost:5173')},split`],
    ['webi', 'About the site', page('https://tracker.example.org')],
    ['webp', 'Whose sign-ins', page('https://tracker.example.org')],
    ['webm', 'More', page('localhost:5173')],
    ['weba', 'A site asks', page('localhost:5173')],
    ['webd', 'A download', page('localhost:5173')],
    ['webx', 'A download that can run', page('localhost:5173')],
    ['weby', 'A message of the page', page('localhost:5173')],
    ['webl', 'HTML file of the project', 'open:done,tabs:git=atlas+page=atlas/docs/report.html'],
    ['webn', 'HTML file that wants the web', 'open:done,tabs:git=atlas+page=atlas/docs/report.html'],
    ['webe', 'Did not open', page('localhost:3000')],
    ['webu', 'A link from a chat', DONE],
    ['sweb', 'Settings, Browser', settings('browser')],
  ],
  Settings: [
    ['set', 'General', settings('general')],
    ['slook', 'Appearance', settings('appearance')],
    ['skeys', 'Keyboard', settings('keyboard')],
    ['sai', 'AI accounts', settings('aiAccounts')],
    ['slink', 'Link an AI account', settings('aiAccounts')],
    ['sgp', 'Git profiles', settings('gitProfiles')],
    ['shost', 'Connect a host', settings('gitProfiles')],
    ['sproj', 'Projects', settings('projects')],
    ['stools', 'Tools', settings('tools')],
    ['sperm', 'Permissions', settings('permissions')],
    ['sedit', 'Editor and terminal', settings('editor')],
    ['sdata', 'About', settings('about')],
  ],
};

/** Every screen: its id, name, section, and the flags that bring the window there. */
export const SCREENS = Object.entries(SECTIONS).flatMap(([section, screens]) =>
  screens.map(([id, name, flags]) => ({ id, name, section, flags })),
);

export const THEMES = [
  { id: 'dark', name: 'Dusk', prefix: 'ref' },
  { id: 'light', name: 'Fog', prefix: 'ref-light' },
];
