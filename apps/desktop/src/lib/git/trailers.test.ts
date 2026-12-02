// A commit's body without the trailers its Co-authors row says, and git's comment lines at its end
// apart.

import { describe, expect, it } from 'vitest';
import { bodyParts, withoutCoAuthors } from './trailers';

describe('the body of a commit with co-authors', () => {
  it('leaves out the Co-authored-by lines of its last paragraph, and the paragraph if that was all', () => {
    expect(
      withoutCoAuthors('Sizes go through one clamp.\n\nCo-authored-by: Kim <k@x>\nco-authored-by: Lee <l@x>'),
    ).toBe('Sizes go through one clamp.');
    expect(withoutCoAuthors('Text.\n\nSigned-off-by: Sam <s@x>\nCo-authored-by: Kim <k@x>\n')).toBe(
      'Text.\n\nSigned-off-by: Sam <s@x>',
    );
    expect(withoutCoAuthors('Co-authored-by: Kim <k@x>')).toBe('');
  });

  it('keeps such a line elsewhere: git reads trailers in the last paragraph only', () => {
    const body = 'Co-authored-by: in the middle\n\nThe end.';
    expect(withoutCoAuthors(body)).toBe(body);
  });
});

describe('git’s comment lines at the end of a body', () => {
  // A merge committed as git prepared it: the paths in conflict as comments, after the trailers.
  const merge = [
    'Co-Authored-By: Kim <k@x>',
    '',
    '# Conflicts:',
    '#\tdocs/a.md',
    '#\tsrc/b.ts',
    '',
  ].join('\n');

  it('are apart from what it says, and the trailers above them are left out', () => {
    const parts = bodyParts(merge);
    expect(parts).toEqual({ text: 'Co-Authored-By: Kim <k@x>', comments: '# Conflicts:\n#\tdocs/a.md\n#\tsrc/b.ts' });
    expect(withoutCoAuthors(parts.text)).toBe('');
    const close = bodyParts('Why.\nCo-authored-by: Kim <k@x>\n# Conflicts:\n#\ta.md');
    expect(withoutCoAuthors(close.text)).toBe('Why.');
  });

  it('are only those at its end; an issue’s number is no comment', () => {
    expect(bodyParts('# Heading\n\nText.')).toEqual({ text: '# Heading\n\nText.', comments: '' });
    expect(bodyParts('Fixes it.\n#123')).toEqual({ text: 'Fixes it.\n#123', comments: '' });
    expect(bodyParts('# Conflicts:\n#\ta.md')).toEqual({ text: '', comments: '# Conflicts:\n#\ta.md' });
    expect(bodyParts('')).toEqual({ text: '', comments: '' });
  });
});
