// A commit's body without the trailers its Co-authors row says.

import { describe, expect, it } from 'vitest';
import { withoutCoAuthors } from './trailers';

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
