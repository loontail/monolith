// The design system's lint rules (apps/desktop/eslint-rules),
// through ESLint with the app's parsers: `monolith/ui-tokens`, `monolith/ui-colours`, and what only the primitives may
// do (primitives.js).

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const app = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "apps",
  "desktop",
);
const require = createRequire(join(app, "package.json"));
const load = async (path) => (await import(pathToFileURL(path).href)).default;

const { Linter } = require("eslint");
const svelte = await load(require.resolve("eslint-plugin-svelte"));
const ts = await load(require.resolve("typescript-eslint"));
const rules = await load(join(app, "eslint-rules", "ui.js"));
const cssParser = await load(join(app, "eslint-rules", "css.js"));
const { PRIMITIVES_ONLY } = await import(
  pathToFileURL(join(app, "eslint-rules", "primitives.js")).href
);

const linter = new Linter({ configType: "flat" });
const config = [
  ...svelte.configs.base,
  { files: ["**/*.ts"], languageOptions: { parser: ts.parser } },
  {
    files: ["**/*.svelte"],
    languageOptions: { parserOptions: { parser: ts.parser } },
  },
  {
    files: ["**/*.svelte", "**/*.ts"],
    plugins: { monolith: rules },
    rules: { "monolith/ui-tokens": "error" },
  },
];
/** What the rule says about a source: the message ids, in order. */
function found(source, filename = "x.svelte") {
  const messages = linter.verify(source, config, { filename });
  for (const m of messages)
    assert.ok(m.ruleId === "monolith/ui-tokens", `${filename}: ${m.message}`);
  return messages.map((m) => m.messageId);
}
const inClass = (classes) => found(`<p class="${classes}">x</p>`);

test("the new names pass", () => {
  assert.deepEqual(
    inClass(
      "surface-card text-caption text-muted hover:bg-hover border-line-strong bg-attention-soft ring-error " +
        "rounded-sm rounded-t-md z-pop shadow-pop bg-diff-add text-code text-hero max-w-[420px] p-[3px] " +
        "data-[state=open]:animate-in ease-standard-not duration grid-cols-[auto_1fr] transition-colors",
    ),
    [],
  );
});

test("fixed colours do not pass, whatever their variants and shape", () => {
  for (const name of [
    "bg-white",
    "text-black",
    "border-white/10",
    "hover:bg-white/[0.06]",
    "bg-red-500",
    "dark:text-zinc-400/60",
    "text-[#a3a3a3]",
    "bg-[rgb(245_165_36/0.08)]",
    "bg-[color-mix(in_srgb,red_18%,transparent)]",
    "data-[x=y]:border-[hsl(1_2%_3%)]",
    "!bg-black",
  ])
    assert.deepEqual(inClass(name), ["colour"], name);
  // A mask's black is no colour of the page.
  assert.deepEqual(
    inClass("[mask-image:linear-gradient(to_right,black_50%,transparent)]"),
    [],
  );
});

test("a colour class has to build: the colours are the tokens and nothing else", () => {
  for (const name of [
    "bg-hovr",
    "text-mutd",
    "hover:border-lines",
    "ring-primry/40",
    "decoration-gray",
  ])
    assert.deepEqual(inClass(name), ["unknown"], name);
  // What is no colour, and the colours CSS has without the tokens.
  assert.deepEqual(
    inClass(
      "text-left text-ellipsis border-2 border-x outline-none ring-2 ring-inset bg-clip-padding " +
        "bg-transparent text-current border-inherit fill-none stroke-2 decoration-dotted " +
        "text-[var(--fg)] bg-(--hover) shadow-window",
    ),
    [],
  );
  // In expressions and scripts: a word of a colour class's form is a class wherever it stands.
  assert.deepEqual(
    found(
      `<script lang="ts">let on = true;</script><p class:text-fg={on} class:bg-nope={on} class={[on && 'text-mutd']}>x</p>`,
    ),
    ["unknown", "unknown"],
  );
  assert.deepEqual(
    found(
      `import { cn } from '@monolith/design-system/utils'; export const a = cn('p-1', true && 'bg-hovr');`,
      "x.ts",
    ),
    ["unknown"],
  );
  // A tone held in a constant or a map, and the keys of an object of classes.
  const held = [
    `<script lang="ts">const TONE: Record<string, string> = { error: 'text-eror', ok: 'text-ok' }; let k = 'error';</script><p class={TONE[k]}>x</p>`,
    `<script lang="ts">const tone = 'text-eror';</script><p class={tone}>x</p>`,
    `<script lang="ts">let on = true;</script><p class={{ 'bg-hovr': on, 'text-fg': on }}>x</p>`,
    `<script lang="ts">let on = true;</script><p class={[{ 'bg-hovr': on }]}>x</p>`,
  ];
  for (const source of held)
    assert.deepEqual(found(source), ["unknown"], source);
  assert.deepEqual(
    found(
      `import { clsx } from 'clsx'; export const a = clsx({ 'bg-hovr': true, 'bg-hover': true });`,
      "x.ts",
    ),
    ["unknown"],
  );
  // The words of that form that are no class: a row of Settings, tailwind-merge's group of grounds,
  // the name of the accent's token for words (the design system's palette.ts).
  assert.deepEqual(
    found(
      `export const row = 'text-size'; export const groups = { 'bg-color': ['surface-card'] }; export const t = { 'accent-text': '#5dc2be' };`,
      "x.ts",
    ),
    [],
  );
});

test("names from before the redesign do not pass", () => {
  for (const name of [
    "text-foreground",
    "bg-background/60",
    "border-border",
    "divide-border-strong",
    "text-muted-foreground",
    "focus:border-ring",
    "bg-ring/40",
    "bg-code",
    "bg-code-head",
    "text-state-error",
    "data-[variant=destructive]:bg-destructive/10",
    "eyebrow",
    "shadow-popover",
  ])
    assert.deepEqual(inClass(name), ["old"], name);
});

test("sizes, radii, layers, times and shadows have names", () => {
  for (const name of [
    "text-[12px]",
    "text-[0.92em]",
    "text-sm",
    "text-xs/5",
    "hover:text-2xl",
  ])
    assert.deepEqual(inClass(name), ["size"], name);
  for (const name of [
    "rounded-[5px]",
    "rounded-t-[4px]",
    "rounded-2xl",
    "rounded px-2",
  ])
    assert.deepEqual(inClass(name), ["radius"], name);
  for (const name of ["z-50", "z-[60]", "-z-10"])
    assert.deepEqual(inClass(name), ["layer"], name);
  for (const name of ["duration-150", "ease-[cubic-bezier(0,0,1,1)]"])
    assert.deepEqual(inClass(name), ["motion"], name);
  for (const name of ["shadow-lg", "shadow-[0_1px_0_red]", "drop-shadow-md"])
    assert.deepEqual(inClass(name), ["shadow"], name);
});

test("classes in expressions and in scripts are read too", () => {
  assert.deepEqual(
    found(
      `<script lang="ts">let on = true;</script><p class={['p-1', on && 'bg-white']}>x</p>`,
    ),
    ["colour"],
  );
  assert.deepEqual(found('<p class={`p-1 ${"text-[11px]"} z-20`}>x</p>'), [
    "size",
    "layer",
  ]);
  assert.deepEqual(
    found(`<script>const box = 'rounded border p-1';</script>`),
    ["radius"],
  );
  assert.deepEqual(found(`export const box = 'h-6 bg-input';`, "x.ts"), [
    "old",
  ]);
  // A single word of a script is a word: `rounded` may be a name.
  assert.deepEqual(found(`export const shape = 'rounded';`, "x.ts"), []);
  assert.deepEqual(
    found(`<Thing triggerClass="text-white" title="bg-white is a class" />`),
    ["colour"],
  );
});

test("a token at a share of its own does not pass: soft grounds are tokens", () => {
  for (const name of [
    "bg-error/10",
    "hover:bg-attention-fill/15",
    "border-ok-fill/[0.55]",
    "decoration-fg/30",
    "data-[x=y]:ring-line/(--share)",
  ])
    assert.deepEqual(inClass(name), ["alpha"], name);
  // A named text size's line height is no share of a colour.
  assert.deepEqual(inClass("w-1/2 basis-1/3"), []);
});

/** What `monolith/ui-colours` says about a source: the message ids, in order. */
const colourConfig = [
  ...svelte.configs.base,
  { files: ["**/*.ts"], languageOptions: { parser: ts.parser } },
  {
    files: ["**/*.svelte"],
    languageOptions: { parserOptions: { parser: ts.parser } },
  },
  { files: ["**/*.css"], languageOptions: { parser: cssParser } },
  {
    files: ["**/*.svelte", "**/*.ts", "**/*.css"],
    plugins: { monolith: rules },
    rules: { "monolith/ui-colours": "error" },
  },
];
function colours(source, filename = "x.svelte") {
  const messages = linter.verify(source, colourConfig, { filename });
  for (const m of messages)
    assert.ok(m.ruleId === "monolith/ui-colours", `${filename}: ${m.message}`);
  return messages.map((m) => m.messageId);
}

test("every colour is a token: nothing writes one of its own", () => {
  // In a component: an attribute, a script, a style block, a style attribute.
  assert.deepEqual(colours(`<path fill="#ff0000" />`), ["raw"]);
  assert.deepEqual(colours(`<path fill="white" />`), ["named"]);
  assert.deepEqual(colours(`<script>const c = '#a3a3a3cc';</script>`), ["raw"]);
  assert.deepEqual(colours(`<p>x</p><style>p { color: #c42b1c; }</style>`), [
    "raw",
  ]);
  assert.deepEqual(
    colours(`<p style="background: rgb(0 0 0 / 5%); color: black">x</p>`),
    ["raw", "named"],
  );
  assert.deepEqual(colours(`<p style:color="red">x</p>`), ["named"]);
  // In a module: every shape of a colour, a named one as a colour's value.
  for (const value of [
    "#abc",
    "#000",
    "#a3a3a3",
    "#a3a3a3cc",
    "rgba(255, 255, 255, 0.2)",
    "hsl(1 2% 3%)",
    "oklch(0.6 0.1 250)",
    "color(srgb 1 0 0)",
  ])
    assert.deepEqual(
      colours(`export const c = '${value}';`, "x.ts"),
      ["raw"],
      value,
    );
  assert.deepEqual(
    colours(
      `export const theme = { '.a': { backgroundColor: 'white', color: 'var(--fg)' } };`,
      "x.ts",
    ),
    ["named"],
  );
  // A derived colour is a named token; a three.js colour is read from the tokens.
  assert.deepEqual(
    colours(
      `export const c = 'color-mix(in srgb, var(--fg) 10%, transparent)';`,
      "x.ts",
    ),
    ["mix"],
  );
  assert.deepEqual(
    colours(
      `import { Color } from 'three'; export const c = new Color(0xff4d4f);`,
      "x.ts",
    ),
    ["number"],
  );
  assert.deepEqual(colours(`export const m = { color: 0x8fb4e8 };`, "x.ts"), [
    "number",
  ]);
  // What is off is dimmed by its tokens, not by opacity.
  assert.deepEqual(
    colours(`<p class="disabled:opacity-45 data-why:opacity-45">x</p>`),
    ["off", "off"],
  );
  // Text with a hash, an id, a word, a number, the system's colours, a mask: fine.
  assert.deepEqual(colours(`<a href="#top">Issue #123 is text</a>`), []);
  assert.deepEqual(
    colours(
      `export const a = 'Issue #123, #12'; export const b = 'white-space'; export const n = 0x811c9dc5 + 0x10ffff;`,
      "x.ts",
    ),
    [],
  );
  assert.deepEqual(
    colours(
      `<p class="forced-colors:bg-[Highlight] bg-transparent text-current opacity-60">x</p>`,
    ),
    [],
  );
});

test("a stylesheet names tokens too; only the palette derives with color-mix", () => {
  assert.deepEqual(
    colours(
      `a { color: #fff; background: rgb(0 0 0 / 5%); border-color: red; }\nb:disabled { opacity: 0.4; }`,
      "packages/design-system/src/styles/x.css",
    ),
    ["raw", "raw", "named", "off"],
  );
  const mix = `c { background: color-mix(in srgb, var(--fg) 10%, transparent); }`;
  assert.deepEqual(colours(mix, "packages/design-system/src/styles/x.css"), ["mix"]);
  assert.deepEqual(colours(mix, "packages/design-system/src/styles/theme.css"), []);
  assert.deepEqual(
    colours(
      `/* #fff in a comment */ d { color: var(--fg); mask-image: linear-gradient(black, transparent); }\n` +
        `@media (forced-colors: active) { e { color: CanvasText; background: Canvas; } }`,
      "packages/design-system/src/styles/x.css",
    ),
    [],
  );
});

test("no text under 12 px", () => {
  assert.deepEqual(found(`<p style:font-size="11px">x</p>`), ["small"]);
  assert.deepEqual(found(`<p style="font-size: 11.5px">x</p>`), ["small"]);
  assert.deepEqual(
    found(
      `<p>x</p><style>p { font-size: 9px; } q { font-size: 12px; }</style>`,
    ),
    ["small"],
  );
  assert.deepEqual(
    found(
      `export const theme = { '.a': { fontSize: '11.5px' }, b: { fontSize: 10 } };`,
      "x.ts",
    ),
    ["small", "small"],
  );
  assert.deepEqual(
    found(
      `export const theme = { '.a': { fontSize: '12px' }, b: { fontSize: 'var(--fs-code)' } };`,
      "x.ts",
    ),
    [],
  );
});

// ---- Primitives only ----

const primitivesConfig = [
  ...svelte.configs.base,
  {
    files: ["**/*.svelte"],
    languageOptions: { parserOptions: { parser: ts.parser } },
  },
  {
    files: ["**/*.svelte"],
    plugins: { monolith: rules },
    rules: PRIMITIVES_ONLY,
  },
];
/** What a component breaks: the message ids of `ui-classes`, the names of the other rules. */
function broken(source) {
  return linter
    .verify(source, primitivesConfig, { filename: "x.svelte" })
    .map((m) => {
      assert.ok(m.ruleId, m.message);
      return m.ruleId === "monolith/ui-classes"
        ? m.messageId
        : m.ruleId.replace(/^svelte\//, "");
    });
}
const withUi = (names, markup) =>
  broken(
    `<script lang="ts">import { ${names} } from '@monolith/design-system';</script>${markup}`,
  );

test("a component built from primitives passes", () => {
  assert.deepEqual(
    withUi(
      "Button, Dialog, ItemRow, Menu, Pressable, Switch",
      `<div class="surface-side flex gap-2 rounded-md p-3 text-row font-semibold leading-5 outline-none focus-inset">
        <Button variant="primary" class="ml-auto w-[200px] min-w-0 flex-1 text-left">Go</Button>
        <Switch checked={on} onchange={set} label="Tray" /><Switch bind:checked={on} label="Tray" />
        <ItemRow title="A title" /><Dialog title="Delete?" /><Menu.Item onselect={f}>x</Menu.Item>
        <Pressable class="h-7 rounded-sm px-2 text-muted hover:bg-hover">Own</Pressable>
        <span title="cut text">x</span>
      </div>`,
    ),
    [],
  );
});

test("a plain text cut by truncate alone is a CutText, its ellipsis against its words", () => {
  for (const markup of [
    `<span class="min-w-0 truncate">{name}</span>`,
    `<span class={cn('truncate', bold && 'font-medium')} use:fullText>{name}</span>`,
    `<p class="truncate text-faint">Plain words</p>`,
    `<span class="truncate text-left [direction:rtl]"><bdi dir="ltr">{path}</bdi></span>`,
  ])
    assert.deepEqual(broken(markup), ["monolith/cut-text"], markup);
  // No drop-in: more than one text, a binding or an action of its own, markup; and CutText itself.
  for (const markup of [
    `<span class="truncate">{a} <span>{b}</span></span>`,
    `<span class="truncate" bind:this={el}>{a}</span>`,
    `<span class="truncate" use:keep>{a}</span>`,
    `<span class="truncate">{@html a}</span>`,
    `<span class="flex">{a}</span>`,
  ])
    assert.deepEqual(broken(markup), [], markup);
  assert.deepEqual(withUi("CutText", `<CutText text={a} class="flex-1 font-medium text-faint" />`), []);
});

test("only primitives render controls, and only they import what they are made of", () => {
  for (const element of [
    "button",
    "select",
    "input",
    "textarea",
    "kbd",
    "dialog",
    "progress",
    "meter",
    "details",
  ])
    assert.deepEqual(
      broken(`<${element} />`),
      ["no-restricted-html-elements"],
      element,
    );
  for (const source of [
    "bits-ui",
    "@lucide/svelte",
    "@lucide/svelte/icons/plus",
    "tailwind-variants",
    "@monolith/design-system/menu/menu",
    "@monolith/design-system/Button.svelte",
    "@monolith/design-system/press",
    "@monolith/design-system/icons/RawIcon.svelte",
    "@monolith/design-system/hold.svelte",
  ])
    assert.deepEqual(
      broken(`<script>import x from '${source}';</script>{x}`),
      ["no-restricted-imports"],
      source,
    );
  for (const source of [
    "@monolith/design-system",
    "@monolith/design-system/icons",
    "@monolith/design-system/utils",
    "@monolith/design-system/theme",
    "@monolith/design-system/identity",
  ])
    assert.deepEqual(
      broken(`<script>import x from '${source}';</script>{x}`),
      [],
      source,
    );
  assert.deepEqual(
    broken(
      `<script>import { invoke } from '@tauri-apps/api/core';</script>{invoke}`,
    ),
    ["no-restricted-imports"],
  );
});

test("what primitives draw is theirs", () => {
  const classes = (names) => broken(`<p class="${names}">x</p>`);
  assert.deepEqual(classes("rounded-full"), ["pill"]);
  assert.deepEqual(classes("rounded-t-full p-1"), ["pill"]);
  assert.deepEqual(classes("animate-spin"), ["motion"]);
  assert.deepEqual(classes("hover:animate-pulse"), ["motion"]);
  assert.deepEqual(classes("leading-[1.4]"), ["type"]);
  assert.deepEqual(classes("tracking-tight"), ["type"]);
  assert.deepEqual(classes("font-bold"), ["type"]);
  assert.deepEqual(classes("bg-card"), ["surface"]);
  // The frame is painted with surface-frame too, which sets what is chosen on it.
  assert.deepEqual(classes("bg-frame"), ["surface"]);
  assert.deepEqual(classes("surface-frame surface-sheet text-accent-text"), []);
  assert.deepEqual(classes("bg-card/60 bg-hover"), []);
  assert.deepEqual(classes("outline-none"), ["outline"]);
  assert.deepEqual(classes("[scrollbar-width:thin]"), ["scroll"]);
  assert.deepEqual(classes("[scrollbar-color:red_blue]"), ["scroll"]);
  assert.deepEqual(classes("[scrollbar-gutter:stable]"), ["scroll"]);
  assert.deepEqual(broken(`<p class={['p-1', on && 'rounded-full']}>x</p>`), [
    "pill",
  ]);
  assert.deepEqual(
    broken(`<script>const c = 'flex bg-side';</script><p class={c}>x</p>`),
    ["surface"],
  );
  assert.deepEqual(
    broken("<p>x</p><style>p { scrollbar-width: thin; }</style>"),
    ["scroll"],
  );
  assert.deepEqual(
    broken("<p>x</p><style>p { scrollbar-color: red blue; }</style>"),
    ["scroll"],
  );
  assert.deepEqual(
    broken("<p>x</p><style>p::-webkit-scrollbar { width: 4px; }</style>"),
    ["scroll"],
  );
  assert.deepEqual(
    broken("<p>x</p><style>p { scrollbar-gutter: stable both-edges; }</style>"),
    ["scroll"],
  );
  assert.deepEqual(withUi("Thing", "<Thing strokeWidth={2} />"), ["stroke"]);
});

test("a control has a tooltip and no title", () => {
  assert.deepEqual(broken('<a href="x" title="Open">x</a>'), ["tooltip"]);
  assert.deepEqual(
    broken('<div role="tab" tabindex="0" title={name}>x</div>'),
    ["tooltip"],
  );
  assert.deepEqual(
    broken('<span title={name}>x</span><div role="img" title="x"></div>'),
    [],
  );
  assert.deepEqual(withUi("Button", '<Button title="Open">x</Button>'), [
    "tooltip",
  ]);
  assert.deepEqual(withUi("Button as B", "<B {title}>x</B>"), ["tooltip"]);
  assert.deepEqual(withUi("Menu", '<Menu.Item title="Open">x</Menu.Item>'), [
    "tooltip",
  ]);
  // A title that is one.
  assert.deepEqual(
    withUi(
      "Popover, KidRow",
      '<Popover.Head title="atlas" /><KidRow title="x" />',
    ),
    [],
  );
  // Not a primitive.
  assert.deepEqual(
    broken(
      `<script>import Card from './Card.svelte';</script><Card title="x" />`,
    ),
    [],
  );
});

test("the class of a primitive places it and nothing else", () => {
  const on = (names) => withUi("Button", `<Button class="${names}">x</Button>`);
  assert.deepEqual(
    on(
      "mt-2 ml-auto w-full max-w-[170px] min-w-0 flex-1 shrink-0 self-end justify-self-start h-full truncate",
    ),
    [],
  );
  for (const name of [
    "bg-selected",
    "text-muted",
    "text-label",
    "border-line",
    "h-9",
    "min-h-[92px]",
    "px-2",
    "rounded-sm",
    "font-semibold",
    "opacity-50",
    "hover:text-fg",
  ])
    assert.deepEqual(on(name), ["look"], name);
  assert.deepEqual(
    withUi("Button", `<Button class={['mt-2', on && 'text-error']}>x</Button>`),
    ["look"],
  );
});

test("a value is bound or has a listener", () => {
  assert.deepEqual(
    withUi("Switch", '<Switch bind:checked={on} onchange={set} label="x" />'),
    ["both"],
  );
  assert.deepEqual(
    withUi(
      "Segmented",
      '<Segmented bind:value onchange={set} label="x" items={items} />',
    ),
    ["both"],
  );
  // Svelte's own inputs do both.
  assert.deepEqual(
    broken(
      `<script>import Own from './Own.svelte';</script><Own bind:value onchange={set} />`,
    ),
    [],
  );
});

// ---- Space, sizes and type by name ----

const space = await import(
  pathToFileURL(join(app, "eslint-rules", "space.js")).href
);
const spaceConfig = [
  ...svelte.configs.base,
  { files: ["**/*.ts"], languageOptions: { parser: ts.parser } },
  {
    files: ["**/*.svelte"],
    languageOptions: { parserOptions: { parser: ts.parser } },
  },
  { files: ["**/*.css"], languageOptions: { parser: cssParser } },
  {
    files: ["**/*.svelte", "**/*.ts", "**/*.css"],
    plugins: { monolith: rules },
    rules: { "monolith/ui-space": "warn" },
  },
];
/** What `monolith/ui-space` says about a source: the message ids, in order. */
function spaced(source, filename = "src/lib/components/x/X.svelte") {
  const messages = linter.verify(source, spaceConfig, { filename });
  for (const m of messages)
    assert.ok(m.ruleId === "monolith/ui-space", `${filename}: ${m.message}`);
  return messages.map((m) => m.messageId);
}
const spacedClass = (classes) => spaced(`<p class="${classes}">x</p>`);

test("every space of the theme has a role, and every drawing it frees is there", async () => {
  const { existsSync } = await import("node:fs");
  assert.ok(space.SPACES.size > 20);
  for (const name of space.SPACES)
    assert.ok(space.ROLES[name], `--spacing-${name} has no role in space.js`);
  for (const name of Object.keys(space.ROLES))
    assert.ok(space.SPACES.has(name), `${name} is no space of theme.css`);
  for (const name of space.WIDTHS)
    assert.ok(!space.SPACES.has(name), `${name} is a width and a space`);
  for (const path of [...space.DRAWN, ...space.TYPE_FREE]) {
    const under = path.startsWith("design-system/")
      ? ["..", "..", "packages"]
      : path.startsWith("components/")
        ? ["src", "lib"]
        : ["src"];
    assert.ok(existsSync(join(app, ...under, path)), path);
  }
});

test("space and sizes by name pass", () => {
  assert.deepEqual(
    spacedClass(
      "min-h-row h-row-label ps-row-x pe-row-end gap-icon p-inset -mx-inset nested-inset rounded-sm " +
        "[&+&]:mt-rows mt-groups px-card px-card-in px-panel gap-section gap-stack pb-float-room " +
        "size-control h-control-sm w-pop-md max-w-chat min-w-menu w-dialog-sm h-bar top-bar " +
        "p-0 p-px p-0.5 p-1.5 p-2.5 p-4.5 gap-12 h-full w-1/2 -translate-y-1/2 inset-0 mx-auto " +
        "max-h-[50%] w-[60ch] h-[1lh] top-[calc(100%-1px)] px-(--row-side) top-[calc(100%+--spacing(1))] " +
        "w-[calc(100%-var(--end))] leading-row leading-line leading-none font-semibold font-mono text-heading " +
        "text-[HighlightText] tracking-(--ls-title) leading-(--lh-code) " +
        "gap-source ms-source py-card-y py-box pe-box max-h-list h-console size-thumb w-switch " +
        "-right-pen-out -left-handle-out pl-title-x max-w-pick min-w-stub w-field-sm max-w-state w-context",
    ),
    [],
  );
  // Outside a list of classes for certain, a word that builds nothing may be a word.
  assert.deepEqual(spaced(`export const corner = 'top-left';`, "src/lib/x.ts"), []);
});

test("a length of its own does not pass: a space, a size, a step off the scale", () => {
  for (const name of [
    "p-[7px]",
    "px-[var(--row-x,13px)]",
    "gap-[0.5rem]",
    "-mt-[3px]",
    "nested-[3px]",
    "top-[calc(100%+4px)]",
    "[--row-side:var(--row-x,13px)]",
    "[padding:3px]",
  ])
    assert.deepEqual(spacedClass(name), ["arbitrary"], name);
  for (const name of ["h-[30px]", "w-[250px]", "max-w-[min(560px,100%)]", "min-h-[38px]", "size-[26px]"])
    assert.deepEqual(spacedClass(name), ["dimension"], name);
  for (const name of ["p-1.25", "p-0.75", "h-13", "pt-24", "max-w-80", "gap-5.5"])
    assert.deepEqual(spacedClass(name), ["step"], name);
});

test("a space keeps to its role, and a glass twin does not pass", () => {
  for (const name of ["gap-row", "h-inset", "w-card", "leading-inset", "w-row", "h-side", "p-icon", "gap-card-y", "w-list", "h-pick"])
    assert.deepEqual(spacedClass(name), ["role"], name);
  for (const name of ["glass:p-1", "glass:-mx-[3px]", "glass:h-8"])
    assert.deepEqual(spacedClass(name), ["twin"], name);
  assert.deepEqual(spacedClass("h-rwo max-w-md"), ["unknown", "unknown"]);
  assert.deepEqual(
    spaced(`<script>const box = 'p-[7px] h-[30px]';</script><p class:pt-24={true}>x</p>`),
    ["arbitrary", "dimension", "step"],
  );
});

test("type comes from the tokens: sizes, line heights, tracking, weights, families", () => {
  for (const name of ["text-[calc(var(--fs-base)+1px)]", "text-[length:var(--x)]", "text-[13px]", "[font-size:13px]"])
    assert.deepEqual(spacedClass(name), ["type"], name);
  for (const name of ["leading-[18px]", "leading-[1.35]", "leading-5", "leading-loose"])
    assert.deepEqual(spacedClass(name), ["leading"], name);
  for (const name of ["tracking-[-0.01em]", "tracking-tight", "-tracking-[0.02em]"])
    assert.deepEqual(spacedClass(name), ["tracking"], name);
  for (const name of ["font-bold", "font-light", "font-[650]", "font-700"])
    assert.deepEqual(spacedClass(name), ["weight"], name);
  for (const name of ["font-serif", "font-['Inter']"])
    assert.deepEqual(spacedClass(name), ["family"], name);
});

test("a stylesheet and a style name tokens too; the tokens and drawings are free", () => {
  assert.deepEqual(
    spaced(
      `a { padding: 6px 10px; margin-top: 2px; width: 220px; --row-x: 13px; }\n` +
        `b { font-size: 12.5px; line-height: 1.3; font-weight: 600; letter-spacing: -0.01em; font-family: system-ui; }\n` +
        `c { font: 12px/1.4 system-ui, sans-serif; }`,
      "packages/design-system/src/styles/x.css",
    ),
    ["stylePx", "stylePx", "stylePx", "stylePx", "type", "type", "type", "type", "type", "type"],
  );
  assert.deepEqual(
    spaced(
      `/* 12px */ a { padding: calc(var(--spacing) * 2) var(--space-pop); margin: 0 1px; width: 100%; ` +
        `box-shadow: 0 1px 3px var(--line); outline-offset: 2px; --press-r: 60px; ` +
        `font: var(--weight-normal) var(--fs-base) / var(--lh-normal) var(--ui-font); ` +
        `font-size: var(--fs-code-span); letter-spacing: inherit; font-weight: var(--weight-semibold); }\n` +
        `@media (max-width: 600px) { b { color: red; } }\n` +
        `@theme inline { --leading-x: 18px; --spacing-y: 30px; }`,
      "packages/design-system/src/styles/theme.css",
    ),
    [],
  );
  assert.deepEqual(spaced(`a { --row: 30px; font-size: 12px; }`, "packages/design-system/src/styles/tokens.css"), []);
  // A drawing's geometry is its own; its type is still the tokens'.
  assert.deepEqual(
    spaced(`<i></i><style>i { width: 6px; top: 3px; line-height: 18px; }</style>`, "packages/design-system/src/Keys.svelte"),
    ["type"],
  );
  assert.deepEqual(
    spaced(`<i></i><style>i { width: 6px; top: 3px; line-height: 18px; }</style>`),
    ["stylePx", "stylePx", "type"],
  );
  // Its classes too: a pill's padding, a tile's size, a step off the scale; a glass twin is still one.
  const drawnClasses = '<i class="pl-[5px] gap-[3px] size-[42px] w-16 glass:p-1"></i>';
  assert.deepEqual(spaced(drawnClasses, "packages/design-system/src/RefPill.svelte"), ["twin"]);
  assert.deepEqual(spaced(drawnClasses), ["arbitrary", "arbitrary", "dimension", "step", "twin"]);
  assert.deepEqual(
    spaced(
      `<p style="padding: 4px; font-size: 13px" style:width="12px" style:font-weight="600" style:height="{h}px" style:font-size="{px}px">x</p>` +
        `<svg><text font-size="19">x</text></svg>`,
    ),
    ["inlinePx", "type", "inlinePx", "type", "type"],
  );
});

test("a canvas and a theme object take their fonts from the design system's typography and the tokens", () => {
  assert.deepEqual(
    spaced(
      "const c = document.createElement('canvas').getContext('2d'); c.font = `${size}px ${family}`; c.font = '12px sans-serif'; c.font = fontOf('code');",
      "src/lib/x.ts",
    ),
    ["canvas", "canvas"],
  );
  assert.deepEqual(
    spaced(
      `export const theme = { '.a': { fontSize: '16px', lineHeight: '1', fontWeight: '600', fontFamily: 'var(--font-sans)' }, b: { fontSize: 'var(--fs-code)', lineHeight: 'var(--lh-code)' } }; export const t = { lineHeight: 1.2 }; term.options.fontFamily = 'monospace';`,
      "src/lib/x.ts",
    ),
    ["type", "type", "type", "type", "type"],
  );
  // The mirrors of the tokens hold their numbers.
  assert.deepEqual(
    spaced(`export const m = { fontSize: 12.5, lineHeight: 21 };`, "packages/design-system/src/base/palette.ts"),
    [],
  );
});
