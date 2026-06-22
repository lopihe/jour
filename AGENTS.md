# AGENTS.md

This document captures the product, security, UX, and engineering principles for `jour`. Future changes should preserve these unless the user explicitly changes direction.

## Product Intent

- `jour` is a browser-only, fully offline journal tool for `jrnl`-format journals.
- The app is loaded as a static bundle and runs without any server.
- One journal at a time.
- The main workflows are:
  - open an existing journal
  - create a new journal
  - view entries
  - create entries
  - edit entries
  - toggle journal encryption
  - save/export the current journal
- The application should feel sparse, deliberate, and minimal. It should not over-explain itself.

## Security Principles

- No intentional cleartext persistence to disk-like browser storage.
- Cleartext file contents and decrypted contents should stay in memory only, and only as long as operationally necessary.
- Best-effort cleanup is required:
  - wipe byte buffers where possible
  - clear session state on close/lock
  - avoid redundant copies of sensitive data
- Passwords must not be intentionally stored persistently.
- In JavaScript, memory wiping is best effort only. Prefer minimizing copies over adding more retention.
- The app should reduce accidental persistence and passive exposure, but it does not claim a hard security boundary against the browser, extensions, or devtools.
- Service workers, analytics, and network activity are out of scope by design and should not be introduced.

## Persistence Model

- Reload resilience is implemented with IndexedDB.
- IndexedDB must never contain cleartext journal data.
- Persisted snapshots are always encrypted before storage.
- For encrypted journals:
  - persisted snapshots are encrypted with key material derived from the journal password
  - the password itself is not stored
  - reloading requires password re-entry to restore the session
- For plain journals:
  - persisted snapshots are still encrypted
  - the encryption uses a built-in static application secret
  - this prevents cleartext storage but is weaker than user-password protection
- The red close button wipes the IndexedDB snapshot and clears the live session.
- Locking the session does not wipe the snapshot. It preserves the locked snapshot for later restore.

## Locking And Session Rules

- Leaving the tab locks the session.
- Pressing `Esc` from the journal view locks the session.
- When a locked encrypted snapshot exists on startup, the unlock prompt should open immediately.
- That startup unlock prompt is not a path back to the start screen.
- In-place unlock after a manual lock or tab-hide lock is a hard lock:
  - no cancel path
  - no `Esc` exit
  - repeated password attempts allowed until success
- The lock boundary should be explicit and unambiguous.
- Replacing an existing locked encrypted journal must require successful password confirmation first.

## File And Format Rules

- `jrnl` compatibility matters.
- Parsing should be best effort.
- Only parseable entries are shown.
- Malformed input should surface warnings rather than fail wholesale.
- Unsupported parts should be skipped conservatively.
- Exported files should remain readable by `jrnl`.
- Serialization should preserve the original file as much as practical, while accepting that malformed/skipped regions may not round-trip perfectly yet.
- Entry storage/export timestamps remain UTC.
- UI timestamps are shown in the user’s local timezone.

## Entry Ordering And Editing

- Entries are displayed in reverse chronological order.
- Export/save remains chronological for compatibility.
- Editing existing entries is supported.
- Creating new entries is supported.
- Existing entries can be edited in an overlay.
- New entries are created in an overlay.
- Raw text is the authoring model.
- A new entry receives its timestamp when the new-entry overlay opens, and that timestamp is reused on save.

## Annotation Model

- Annotations are inline and should read like text unfolding, not like footnotes.
- Nested annotation expansion is supported.
- The supported annotation syntaxes are:
  - block: `((label ... ))`
  - inline: `((label | expansion))`
- Block annotation indentation is for readability and visual hierarchy, not structural parsing.
- Structural wrapper whitespace around block annotations must not render as annotation content.
- Inline annotations must render inline and preserve surrounding text flow.
- Block annotations may render as an indented expansion under the label.
- Editing annotations should be fast enough to be used routinely, not treated as a novelty.
- Annotation authoring is selection-based in the edit overlay.
- The shortcut flows matter:
  - `Ctrl+Enter` / `Cmd+Enter` creates a block annotation from the current selection
  - `Ctrl+Space` / `Cmd+Space` creates an inline annotation from the current selection
  - the selected text becomes the annotation label
  - block insertion places the caret directly inside the indented content area
  - pressing `Enter` inside block content should preserve indentation and nesting depth

## UI Principles

- Minimalistic, black overall tone.
- The palette is intentionally restrained and mostly monochrome.
- Text and chrome should be visually distinct, with text lighter than the surrounding controls.
- Avoid unnecessary labels, helper copy, statistics, or decorative explanation.
- The top-left title is `jour`.
- The top-right controls are the persistent action cluster:
  - save/download
  - encryption lock
  - close
- Those controls may use accent colors for quick recognition.
- Overlays should be simple, keyboard-friendly, and visually quiet.
- Confirm/cancel language is intentionally minimal:
  - `yes`
  - `no`
- The new-entry action should be prominent and visually centered above the entry list.
- The edit overlay should use almost the full viewport height without collisions between the text area and the controls.

## Start Screen Principles

- The start screen is structurally simple.
- `open` and `new` are the primary entry points.
- They should have equal visual weight.
- They sit around the center and are separated by a vertical divider.
- No unnecessary explanatory copy should appear there.
- During startup bootstrap, the app should avoid flashing the wrong screen state before persisted-session detection finishes.
- Persisted locked/unlocked session state should be resolved before the first meaningful screen is shown.

## Password And Prompt Principles

- Password fields should focus automatically when the prompt opens.
- For encryption setup:
  - pressing Enter in the first password field moves focus to the second
  - pressing Enter in the second submits
- Password prompts should use the minimal label that fits the current context.
- Re-prompts should avoid surprising dismissal or accidental closure.
- Overlay `Esc` behavior should respect context:
  - normal overlays use `no`
  - hard-lock unlock prompts should not be escapable

## Engineering Principles

- Keep the app browser-only and offline.
- Keep CSP compatible with local development tooling.
- In dev, Vite may require inline styles and local `ws:`/`http:` connections for CSS and HMR.
- In production, keep CSP as strict as practical without breaking the static app.
- Prefer simple architecture, but not at the expense of clarity in security-sensitive flows.
- Reduce duplication in session state and transient secret handling.
- When code becomes branch-heavy, prefer explicit state transitions and small helpers.
- Preserve behavior while simplifying.
- Best candidates for separation are:
  - state/actions
  - save/export logic
  - persistence/snapshot logic
  - pure parsing/annotation logic
- Pure modules such as parsing, annotations, and crypto should stay easy to test independently.

## Implementation Constraints For Future Changes

- Do not add a server requirement.
- Do not introduce cleartext persistence in IndexedDB, localStorage, or other browser storage.
- Do not weaken the lock-on-hide and lock-on-escape behavior unless explicitly requested.
- Do not remove `jrnl` compatibility goals.
- Do not replace the minimal UI direction with a conventional dashboard-style interface.
- Do not add unrelated metadata, linked-file support, or multi-journal concurrency unless requested.
- Be careful when changing unlock flows: they are security-sensitive and heavily iterated already.

## Verification Expectations

- After meaningful changes, run `npm run build`.
- If behavior changes affect lock/unlock, persistence, save/export, or annotation rendering, prefer targeted manual verification in the browser as well.
