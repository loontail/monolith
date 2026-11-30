// DEV ONLY. Rich tool cards and links in the dev mocks: with `previews`, m1's
// history adds a turn with a Read (its excerpt and real line numbers), an Edit and a Write
// (the CLI's own patch), a commit and a push (git chips, an output with a path and a web
// address), a Read of a PDF (its page images), and an answer with file code spans, a local
// and a remote image, formulas and a hostile one. Placeholders only.

import type { Value } from '$lib/ipc/client';
import { SHOT_HASH } from './attachments';
import type { MockArea } from './registry';
import { p, Script } from './script';

const SESSION_LINES = [
  'use std::sync::atomic::{AtomicU32, Ordering};',
  'use windows::Win32::System::Console::{ResizePseudoConsole, COORD, HPCON};',
  '',
  'use crate::{pack, Result};',
  '',
  '/// The widest console the runtime accepts.',
  'pub const MAX_COLS: u16 = 1000;',
  '/// The tallest console the runtime accepts.',
  'pub const MAX_ROWS: u16 = 500;',
];

function finished(
  s: Script,
  toolUseId: string,
  text: string,
  structured: Record<string, Value>,
  extra = {},
): void {
  s.add(
    'toolCallFinished',
    {
      toolUseId,
      result: { text, truncated: false, bytes: text.length, ...extra },
      structured: { v: 1, ...structured },
      durationMs: 300,
    },
    300,
  );
}

function started(
  s: Script,
  toolUseId: string,
  name: string,
  kind: string,
  input: Record<string, Value>,
): void {
  s.add('toolCallStarted', { toolUseId, name, kind, input }, 120);
}

function turn(): Script {
  const s = new Script('m1-prev');
  s.add('userPrompt', { text: 'Show me what you touched, with previews.', attachments: [] }, 900, {
    itemId: 'm1-prev-u1',
  });
  s.status('working', 30);

  const read = p('crates/monolith-pty/src/session.rs');
  started(s, 'm1-prev-t1', 'Read', 'read', { file_path: read, offset: 3, limit: 9 });
  finished(s, 'm1-prev-t1', SESSION_LINES.map((l, i) => `${String(i + 3).padStart(6)}\t${l}`).join('\n'), {
    kind: 'read',
    tool: 'Read',
    type: 'text',
    filePath: read,
    startLine: 3,
    numLines: SESSION_LINES.length,
    totalLines: 39,
  });

  const readme = p('README.md');
  started(s, 'm1-prev-t2', 'Edit', 'edit', {
    file_path: readme,
    old_string: 'Placeholder readme of the dev mocks.',
    new_string: 'The dev mocks: previews of images, data and logs.\nSee docs/previews/guide.md.',
  });
  finished(s, 'm1-prev-t2', 'The file README.md has been updated.', {
    kind: 'edit',
    tool: 'Edit',
    filePath: readme,
    userModified: false,
    patch: [
      {
        oldStart: 1,
        oldLines: 3,
        newStart: 1,
        newLines: 4,
        lines: [
          ' # monolith',
          ' ',
          '-Placeholder readme of the dev mocks.',
          '+The dev mocks: previews of images, data and logs.',
          '+See docs/previews/guide.md.',
        ],
      },
    ],
    gitDiff: { status: 'modified', additions: 2, deletions: 1, changes: 3 },
  });

  const plan = p('docs/previews/plan.md');
  started(s, 'm1-prev-t3', 'Write', 'write', {
    file_path: plan,
    content: '# Plan\n\n1. Previews.\n2. Links.\n',
  });
  finished(s, 'm1-prev-t3', `File created successfully at: ${plan}`, {
    kind: 'write',
    tool: 'Write',
    type: 'create',
    filePath: plan,
    patch: [
      {
        oldStart: 0,
        oldLines: 0,
        newStart: 1,
        newLines: 4,
        lines: ['+# Plan', '+', '+1. Previews.', '+2. Links.'],
      },
    ],
  });

  started(s, 'm1-prev-t4', 'Bash', 'bash', {
    command: 'git commit -am "Previews" && git push',
    description: 'Commit and push',
  });
  finished(
    s,
    'm1-prev-t4',
    '[main 3f9c2ab] Previews\n 2 files changed, 6 insertions(+), 1 deletion(-)\ncrates/monolith-pty/src/session.rs:21: unchanged\nTo https://example.com/mock/monolith.git\n   1a2b3c4..3f9c2ab  main -> main',
    {
      kind: 'shell',
      tool: 'Bash',
      interrupted: false,
      gitOperation: {
        commit: { sha: '3f9c2ab5d41e7f0a', kind: 'committed', branch: 'main' },
        push: { branch: 'main' },
      },
    },
  );

  const pdf = p('docs/previews/spec.pdf');
  started(s, 'm1-prev-t5', 'Read', 'read', { file_path: pdf, pages: '1-2' });
  finished(
    s,
    'm1-prev-t5',
    'PDF pages 1-2 extracted.',
    {
      kind: 'read',
      tool: 'Read',
      type: 'parts',
      filePath: pdf,
      originalSize: 482_113,
      count: 2,
      firstPage: 1,
    },
    {
      images: 1,
      attachments: [
        {
          hash: SHOT_HASH,
          mediaType: 'image/png',
          bytes: 612_004,
          stored: true,
          original: true,
          width: 2048,
          height: 1280,
        },
      ],
    },
  );

  s.text(
    [
      'I read `crates/monolith-pty/src/session.rs:9` and tidied `README.md`; the guide is `docs/previews/guide.md`, the data `docs/previews/files.csv`, `docs/previews/package.json` and `docs/previews/server.log`, the pictures `docs/previews/chart.png` and `docs/previews/logo.svg`, and the build output `docs/previews/tool.bin`.',
      '',
      'The chart: ![The weekly chart](docs/previews/chart.png)',
      '',
      'Documents and data: `docs/previews/budget.xlsx`, `docs/previews/people.sqlite`, `docs/previews/billing.sqlite`, `docs/previews/events.parquet`, `docs/previews/source.zip`, `docs/previews/secret.zip`, `docs/previews/tool.jar`, `docs/previews/backup.7z`, `docs/previews/vault.7z`, `docs/previews/plan.docx`, `docs/previews/review.pptx`, `docs/previews/old.doc`, `docs/previews/locked.docx`, `docs/previews/book.epub`, `docs/previews/weekly.ipynb`, `docs/previews/sans.ttf`, `docs/previews/scan.tiff` and `docs/previews/ci.yaml`.',
      '',
      'Media, pages and models: `docs/previews/intro.mp4`, `docs/previews/theme.wav`, `docs/previews/clip.mkv`, `docs/previews/spec.pdf`, `docs/previews/page.html`, `docs/previews/bracket.stl` and `docs/previews/part.step`; the FreeCAD model `docs/previews/bracket.FCStd` and the capture `docs/previews/capture.dat`.',
      '',
      'A remote image stays text: ![remote](https://example.com/remote.png). A path outside the project stays code: `D:\\elsewhere\\notes.md`.',
      '',
      'The energy is $E = mc^2$, and',
      '',
      '$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$',
      '',
      'A formula that asks for a link stays text: $\\href{javascript:alert(1)}{click}$',
    ].join('\n'),
  );
  s.turn(6_000, 900, 300, 24_000, 0.04);
  s.status('idle');
  return s;
}

export const previews: MockArea = {
  flags: {
    previews: 'm1 adds a turn with rich tool cards, path links, a local image and formulas (W3-06b)',
  },
  seed: (world) => {
    if (world.flags.has('previews')) world.session(world.chat('m1')).record(turn());
  },
};
