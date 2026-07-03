# Study PDF Companion

A browser-based study app for lecture PDFs (typed or handwritten). Core loop: view a slide → optionally highlight → delete it when covered → move on. When stuck, one keystroke (`C`) copies the slide plus full context to the clipboard for pasting into Claude or Gemini in a side-by-side window.

No backend, no accounts, no AI API keys — PDFs never leave the device. All state (deleted pages, highlights, progress) persists in IndexedDB, keyed by a SHA-256 hash of the file contents, so reopening the same PDF (even renamed) restores everything.

## Run

```bash
npm install
npm run dev        # dev server
npm run build      # static build in dist/
npm run preview    # serve the build locally
```

Deploy `dist/` to any static host (GitHub Pages, Netlify, …). Must be served over **HTTPS or localhost** — the Clipboard API requires a secure context.

Pushing to `main` auto-deploys to GitHub Pages via `.github/workflows/deploy.yml` (repo Settings → Pages → Source must be "GitHub Actions"; the workflow sets this up on first run).

A small test lecture is included at `sample/sample-lecture.pdf` (regenerate with `node scripts/make-sample.mjs`).

## Using it

1. Drop a lecture PDF on the home screen. Enter course name + lecture title (prefilled from the filename; used in AI prompts). Optionally let the app store a copy for quick reopen.
2. Click **📝** once per new AI chat to copy the session prompt (template editable in ⚙ settings), and **Claude** / **Gemini** to open the chatbot in a half-screen popup.
3. Study: **→/Space** next, **←** previous, **Delete** removes the covered slide (restore from the bottom tray or Ctrl+Z), **H** highlighter, **E** eraser, **C** copies the current slide (2× PNG with caption bar + extracted text) for pasting into the chat.
4. **⬇** exports a new PDF with only the remaining pages, highlights burned in, as `{name}-studied.pdf`. The original file is never modified.

On tablets: stylus draws (fingers pan/zoom — palm rejection), single-finger swipe changes slides, pinch zooms, double-tap resets zoom.

## Cross-device sync

Two mechanisms, sharing the same merge logic (per-lecture last-writer-wins by `lastOpened`; settings by `updatedAt`; PDFs never sync — state re-attaches by content hash when the same file is opened):

- **Automatic (GitHub gist):** in ⚙ settings, paste a GitHub token with only the `gist` scope (create at github.com/settings/tokens) on each device. The app pulls on load/return-to-home and pushes ~5 s after changes, into a secret gist. The token stays in that device's localStorage and is never part of the synced payload.
- **Manual (file):** home-screen Export/Import progress buttons move one small JSON file between devices.

Don't study the *same* lecture on two devices simultaneously — last writer wins per lecture.

## Testing

`scripts/smoke.mjs` drives the built app end to end in headless Chrome (open → navigate → delete/undo/redo → highlight → clipboard → export → persistence across reload). It needs `puppeteer-core` and a Chrome binary:

```bash
npm run build && npm run preview -- --port 4173 &
npm i --no-save puppeteer-core
node scripts/smoke.mjs
```

## Architecture

| Path | Role |
|-|-|
| src/App.jsx | Wiring: open flow, persistence, shortcuts, clipboard/export actions |
| src/state/docReducer.js | Pages + strokes + single shared undo/redo stack (cap 200) |
| src/components/Viewer.jsx | Page canvas + overlay, pointer input (draw/erase/pan/pinch/swipe) |
| src/lib/pdfEngine.js | pdf.js loading, rendering, text extraction |
| src/lib/ai.js | Slide→PNG with caption bar, slide text bundle, ClipboardItem cascade |
| src/lib/exportPdf.js | pdf-lib export of remaining pages with strokes drawn in |
| src/lib/db.js | IndexedDB stores: documents, pageStates, strokes, settings, files |

Stroke coordinates are normalized 0–1 relative to page dimensions; widths are stored in PDF points, so highlights stay aligned at any zoom and in the export (page rotation handled via pdf.js `convertToPdfPoint`).
