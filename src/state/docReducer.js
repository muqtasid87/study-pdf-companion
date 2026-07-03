// Single shared undo/redo history covering page deletes/restores and
// highlight strokes/erases, capped at UNDO_CAP entries.
const UNDO_CAP = 200;

export function makeInitialState() {
  return {
    pageCount: 0,
    current: 0,
    deleted: new Set(),
    strokesByPage: {},
    undoStack: [],
    redoStack: [],
  };
}

export function nextRemaining(deleted, pageCount, from, dir) {
  for (let i = from + dir; i >= 0 && i < pageCount; i += dir) {
    if (!deleted.has(i)) return i;
  }
  return -1;
}

function pushUndo(stack, entry) {
  const next = [...stack, entry];
  if (next.length > UNDO_CAP) next.shift();
  return next;
}

// After deleting pageIndex, pick the new current page: next remaining after
// it, else previous remaining, else keep it (fully-done state).
function applyDelete(state, pageIndex) {
  const deleted = new Set(state.deleted);
  deleted.add(pageIndex);
  let current = state.current;
  if (deleted.has(current)) {
    let next = nextRemaining(deleted, state.pageCount, pageIndex, +1);
    if (next === -1) next = nextRemaining(deleted, state.pageCount, pageIndex, -1);
    current = next === -1 ? pageIndex : next;
  }
  return { deleted, current };
}

function withStrokes(state, pageIndex, list) {
  return { ...state.strokesByPage, [pageIndex]: list };
}

export function docReducer(state, action) {
  switch (action.type) {
    case 'INIT': {
      const deleted = new Set(action.deleted ?? []);
      let current = action.current ?? 0;
      if (deleted.has(current)) {
        let next = nextRemaining(deleted, action.pageCount, current, +1);
        if (next === -1) next = nextRemaining(deleted, action.pageCount, current, -1);
        if (next !== -1) current = next;
      }
      return {
        ...makeInitialState(),
        pageCount: action.pageCount,
        current: Math.min(Math.max(current, 0), Math.max(action.pageCount - 1, 0)),
        deleted,
        strokesByPage: action.strokesByPage ?? {},
      };
    }

    case 'SET_CURRENT': {
      if (state.deleted.has(action.pageIndex)) return state;
      if (action.pageIndex < 0 || action.pageIndex >= state.pageCount) return state;
      return { ...state, current: action.pageIndex };
    }

    case 'NAVIGATE': {
      const next = nextRemaining(state.deleted, state.pageCount, state.current, action.dir);
      if (next === -1) return state;
      return { ...state, current: next };
    }

    case 'DELETE_PAGE': {
      const pageIndex = action.pageIndex ?? state.current;
      if (state.deleted.has(pageIndex)) return state;
      const { deleted, current } = applyDelete(state, pageIndex);
      return {
        ...state,
        deleted,
        current,
        undoStack: pushUndo(state.undoStack, { type: 'delete', pageIndex }),
        redoStack: [],
      };
    }

    case 'RESTORE_PAGE': {
      if (!state.deleted.has(action.pageIndex)) return state;
      const deleted = new Set(state.deleted);
      deleted.delete(action.pageIndex);
      return {
        ...state,
        deleted,
        current: action.pageIndex,
        undoStack: pushUndo(state.undoStack, { type: 'restore', pageIndex: action.pageIndex }),
        redoStack: [],
      };
    }

    case 'RESTORE_ALL': {
      if (state.deleted.size === 0) return state;
      const pageIndices = [...state.deleted];
      return {
        ...state,
        deleted: new Set(),
        undoStack: pushUndo(state.undoStack, { type: 'restoreAll', pageIndices }),
        redoStack: [],
      };
    }

    case 'ADD_STROKE': {
      const { pageIndex, stroke } = action;
      const list = [...(state.strokesByPage[pageIndex] ?? []), stroke];
      return {
        ...state,
        strokesByPage: withStrokes(state, pageIndex, list),
        undoStack: pushUndo(state.undoStack, { type: 'stroke', pageIndex, stroke }),
        redoStack: [],
      };
    }

    case 'ERASE_STROKES': {
      const { pageIndex, strokeIds, sessionId } = action;
      const existing = state.strokesByPage[pageIndex] ?? [];
      const removed = existing.filter((s) => strokeIds.includes(s.id));
      if (removed.length === 0) return state;
      const kept = existing.filter((s) => !strokeIds.includes(s.id));
      // Merge consecutive erases from one eraser drag into a single undo entry.
      const top = state.undoStack[state.undoStack.length - 1];
      let undoStack;
      if (top && top.type === 'erase' && top.sessionId === sessionId && top.pageIndex === pageIndex) {
        undoStack = [
          ...state.undoStack.slice(0, -1),
          { ...top, strokes: [...top.strokes, ...removed] },
        ];
      } else {
        undoStack = pushUndo(state.undoStack, { type: 'erase', pageIndex, strokes: removed, sessionId });
      }
      return {
        ...state,
        strokesByPage: withStrokes(state, pageIndex, kept),
        undoStack,
        redoStack: [],
      };
    }

    case 'UNDO': {
      const entry = state.undoStack[state.undoStack.length - 1];
      if (!entry) return state;
      const undoStack = state.undoStack.slice(0, -1);
      const redoStack = [...state.redoStack, entry];
      switch (entry.type) {
        case 'delete': {
          const deleted = new Set(state.deleted);
          deleted.delete(entry.pageIndex);
          return { ...state, deleted, current: entry.pageIndex, undoStack, redoStack };
        }
        case 'restore': {
          const { deleted, current } = applyDelete(state, entry.pageIndex);
          return { ...state, deleted, current, undoStack, redoStack };
        }
        case 'restoreAll': {
          const deleted = new Set(state.deleted);
          entry.pageIndices.forEach((i) => deleted.add(i));
          let current = state.current;
          if (deleted.has(current)) {
            let next = nextRemaining(deleted, state.pageCount, current, +1);
            if (next === -1) next = nextRemaining(deleted, state.pageCount, current, -1);
            if (next !== -1) current = next;
          }
          return { ...state, deleted, current, undoStack, redoStack };
        }
        case 'stroke': {
          const list = (state.strokesByPage[entry.pageIndex] ?? []).filter((s) => s.id !== entry.stroke.id);
          return { ...state, strokesByPage: withStrokes(state, entry.pageIndex, list), undoStack, redoStack };
        }
        case 'erase': {
          const list = [...(state.strokesByPage[entry.pageIndex] ?? []), ...entry.strokes];
          return { ...state, strokesByPage: withStrokes(state, entry.pageIndex, list), undoStack, redoStack };
        }
        default:
          return state;
      }
    }

    case 'REDO': {
      const entry = state.redoStack[state.redoStack.length - 1];
      if (!entry) return state;
      const redoStack = state.redoStack.slice(0, -1);
      const undoStack = pushUndo(state.undoStack, entry);
      switch (entry.type) {
        case 'delete': {
          const { deleted, current } = applyDelete(state, entry.pageIndex);
          return { ...state, deleted, current, undoStack, redoStack };
        }
        case 'restore': {
          const deleted = new Set(state.deleted);
          deleted.delete(entry.pageIndex);
          return { ...state, deleted, current: entry.pageIndex, undoStack, redoStack };
        }
        case 'restoreAll': {
          return { ...state, deleted: new Set(), undoStack, redoStack };
        }
        case 'stroke': {
          const list = [...(state.strokesByPage[entry.pageIndex] ?? []), entry.stroke];
          return { ...state, strokesByPage: withStrokes(state, entry.pageIndex, list), undoStack, redoStack };
        }
        case 'erase': {
          const ids = new Set(entry.strokes.map((s) => s.id));
          const list = (state.strokesByPage[entry.pageIndex] ?? []).filter((s) => !ids.has(s.id));
          return { ...state, strokesByPage: withStrokes(state, entry.pageIndex, list), undoStack, redoStack };
        }
        default:
          return state;
      }
    }

    default:
      return state;
  }
}
