# Design guide

How Booth Dashboard's editor looks and behaves, and where its ideas come from. Read this before adding or changing anything people see, so the app stays consistent.

## Where things go

| Place | What belongs there |
| --- | --- |
| **Left rail** (Add, Companion, Layers, Variables) | Things to bring in or look up. One panel at a time; it floats over the canvas on screens up to 1250 px wide. |
| **Right panel** | Only what's selected: the widget, several widgets, or the page. Nothing else. |
| Right panel tabs | **Function → Appearance → Feedback**, one row, never tabs inside tabs. Picking a widget always opens Function. |
| Right panel footer | Position, size, stacking, lock and hide, under its own heading in the canvas's darker shade, so it never reads as one of the widget's settings. Always in view. |
| **Toolbar** | Undo, View, search, Companion status, Automation, Screens, Settings, Operate. No widget buttons. |
| **Settings** | Anything that applies to the whole dashboard. **Style** is first: people choose it once, there. |
| **⌘K** | Everything. A new widget goes in `ADD_GROUPS` (`addpanel.js`), a new setting in `TOPICS` with search words (`settings.js`), a new command in `paletteItems()` (`main.js`). |

Styling one widget or page differently stays possible but quiet: the last, folded section of Appearance, and **Restyle this page…** in the page panel.

## The look

- Tokens are at the top of `public/editor.css`, under `body.mode-edit`. Use them (`--panel`, `--card`, `--field`, `--line`, `--muted`, `--accent`, `--r-s/m/l`, `--ctl`, `--ring`, `--pop`), not new colors or sizes.
- `editor.css` is for Edit mode. Never restyle anything inside `#canvas` there: widgets must look exactly as they do in Operate mode. Widgets, skins and Operate mode live in `app.css`.
- One accent color, for the current thing and the main action. One primary button per window.
- In the right panel the sections of a tab form one rounded list with thin dividers. Each has an icon (`SECTION_ICONS` in `inspector.js`), and opening one folds the others. Inside a section, only lists people build (actions, rules) and Companion buttons get a box.
- Icons are Material Icons, with a `title` and an `aria-label` when there's no text beside them.
- On / off settings are switches (any checkbox in the editor becomes one). Two to five choices are a `.seg`.
- Everything has a visible focus ring, works from the keyboard and closes with Esc. `modal()` handles this for windows.
- Motion is short (0.1–0.3 s), shows what changed, and stops under Reduce Motion. Helpers are in `motion.js`.
- Something destructive gets **Undo** in its message (`toast(msg, '', { action })`) rather than a question first, when undo can bring it back.

## Design references

The app is plain JavaScript and CSS with no build step, and these are React libraries, so nothing is installed or copied from them. We borrow patterns and write our own version. When a feature needs a new component, look here first.

| Project | License | Use it for | In the app now |
| --- | --- | --- | --- |
| [shadcn/ui](https://github.com/shadcn-ui/ui) | MIT | Tokens, proportions, form controls, cards, tabs | The token set and every shared control in `editor.css` |
| [Base UI](https://github.com/mui/base-ui) | MIT | How dialogs, menus, tabs and switches behave with a keyboard and screen reader | `modal()`, tab arrow keys, roles and labels |
| [Sonner](https://github.com/emilkowalski/sonner) | MIT | Messages | `toast()`: stacking, fan-out on hover, action button |
| [cmdk](https://github.com/dip/cmdk) | MIT | Command palette | `palette.js` (⌘K) |
| [NumberFlow](https://github.com/barvian/number-flow) | MIT | Numbers that change | `flowNumber()`: the Screens count |
| [Animate UI](https://github.com/imskyleen/animate-ui) | MIT + Commons Clause | Small transitions on tabs, switches, menus | `slidePill()`: the tab underline |
| [BoardUI](https://github.com/BoardUI/boardui) | MIT (Pro parts aren't) | Settings windows, sidebars, tree views, data tables | Settings' grouped topic list |
| [AffectUI](https://github.com/flohoeller/affectui) | MIT (Pro parts aren't) | Segmented controls, progress trackers, loaders | Not yet |
| [Bencho](https://github.com/cabralorenzo/bencho) | MIT (not its name, logo or photos) | Sliders, slide-to-confirm, checklists, press feedback: good for widgets | Not yet |
| [Magic UI](https://github.com/magicuidesign/magicui) | MIT | Celebratory or showcase moments. Sparingly: this is a tool used live | Not yet |
| [React Bits](https://github.com/DavidHDev/react-bits) | MIT + Commons Clause | Animated backgrounds, for page backgrounds and the inactivity screen | Not yet |

**MIT + Commons Clause** (Animate UI, React Bits): take ideas only, never code. If code is ever adapted from one of the MIT projects, add its copyright line to `NOTICE.md`.

## The right panel's building blocks

All in `public/js/inspector.js`. Use these before inventing another control.

- **Order:** what it's called, what it does, optional parts, fine tuning. A newcomer should be able to stop after the first open section.
- **`section({ title, note, sw }, open, …)`**: `note()` sums up what's inside while it's folded (`{ warn: 'Needs a variable' }` shows in amber when something still has to be set). `sw` puts an on / off switch in the heading of an optional part. `open` marks the section to start with; the first one that has it opens.
- **`more(w, label, paths, …)`**: settings with a sensible default that few people change. A dot shows when one of `paths` has been changed.
- **`choices(…)`**: one pick from two to four that need explaining (icon, name, one line). Use `seg()` when the names speak for themselves, a `select` for long lists.
- **`swatches(…)`**: every color has its name under it. **`slider(…)`**: name, track and number on one line.
- **Lists that grow** (actions, rule changes, status items): show only what's been added, plus one **Add…** button that opens a menu.
- **Picking a Companion button:** `locEditor()`, picture and name first, numbers second.
- **Words:** say what happens (“Turns red at”), not how it works (“Peak threshold”). American spelling. No symbols for “is more than”. Nothing may be cut off or run out of its box at 320 px.
