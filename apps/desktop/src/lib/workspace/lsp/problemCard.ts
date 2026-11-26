// F8 and Shift+F8 (files-editor.md 2.8): the next and the previous problem of the file, with its
// message in the card that a hover shows.

import { forEachDiagnostic, nextDiagnostic, previousDiagnostic } from '@codemirror/lint';
import { type EditorState, type Extension, StateEffect, StateField } from '@codemirror/state';
import { type Command, showTooltip, type Tooltip } from '@codemirror/view';

const setCard = StateEffect.define<Tooltip | null>();

const card = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setCard)) return e.value;
    return tr.docChanged || tr.selection ? null : value;
  },
  provide: (field) => showTooltip.from(field),
});

/** The messages at the caret, as CodeMirror's own card shows them: text only. */
function cardAt(state: EditorState): Tooltip | null {
  const at = state.selection.main;
  const rows: { severity: string; message: string; source: string | undefined }[] = [];
  forEachDiagnostic(state, (d, from, to) => {
    if (from <= at.to && to >= at.from)
      rows.push({ severity: d.severity, message: d.message, source: d.source });
  });
  if (rows.length === 0) return null;
  return {
    pos: at.from,
    end: at.to,
    above: true,
    create() {
      const dom = document.createElement('div');
      dom.className = 'cm-tooltip-lint';
      dom.setAttribute('role', 'status');
      for (const row of rows) {
        const line = document.createElement('div');
        line.className = `cm-diagnostic cm-diagnostic-${row.severity}`;
        line.textContent = row.message;
        if (row.source) {
          const source = document.createElement('div');
          source.className = 'cm-diagnosticSource';
          source.textContent = row.source;
          line.append(source);
        }
        dom.append(line);
      }
      return { dom };
    },
  };
}

export const problemCard = (): Extension => card;

/** Goes to a problem and shows what it says. */
export const stepProblem =
  (dir: 1 | -1): Command =>
  (view) => {
    if (!(dir === 1 ? nextDiagnostic : previousDiagnostic)(view)) return false;
    view.dispatch({ effects: setCard.of(cardAt(view.state)), scrollIntoView: true });
    return true;
  };
