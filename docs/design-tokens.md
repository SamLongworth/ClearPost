# Design tokens

The tokens are defined once, in `app/globals.css` (a Tailwind `@theme` block plus a few CSS variables).
Components use the utilities (`bg-frame`, `text-on-frame-muted`, `rounded-panel` ...), never raw hex
values. This page lists every token, what it is for, and the rules that go with them.
`PROJECT_BRIEF.md` section 8 describes the layout of each screen.

Last change: **6 Dec 2026, redesign.** The app is mostly black and white: a black frame, white surfaces, and
ink blue `#23407A` as the single accent. Status colours are used for meaning only.

## Hard rules

- Flat: no box shadows, gradients, glow, blur or glass.
- No pill shapes: radii are 2px (chips), 3px (buttons and inputs), 4px (panels), and nothing larger.
- No emoji, no sparkle or "AI" icons.
- Sentence case and British spelling.
- No sidebar: navigation is the top bar.
- Text contrast is at least 4.5:1, and colour never carries meaning alone (every status is a text chip).
- Numerals are always tabular.

The browser tests check the first two rules (shadows, gradients, radii) and contrast on the black frame,
for the review queue, the invoice detail and the approver portal (`e2e/support/design.ts`).

## Colours

| Token | Value | Use |
|---|---|---|
| `page` | `#FAFBFC` | Page background (was `#F6F7F8` before the redesign) |
| `surface` | `#FFFFFF` | Panels, the context bar, the action bar |
| `surface-subtle` | `#FAFBFC` | Totals rows, footers |
| `line` | `#E2E5E9` | Panel borders |
| `line-strong` | `#CBD1D8` | Inputs, secondary buttons, the totals rule |
| `divider` | `#EEF0F3` | Row dividers |
| `ink` | `#14181F` | Text |
| `ink-secondary` | `#3A4350` | Secondary text |
| `muted` | `#5B6572` | Labels and notes |
| `accent` | `#23407A` | **The single accent:** primary buttons, links, the active tab |
| `accent-hover` | `#16294F` | Primary button and link hover |
| `accent-tint` | `#EEF1F7` | Selected backgrounds |
| `disabled` | `#DDE1E7` | A disabled primary button |

### The frame (black top bar, header bands, the queue's table header)

| Token | Value | Use |
|---|---|---|
| `frame` | `#14181F` | The top bar, the invoice and portal header bands, the queue's header row |
| `frame-line` | `#2C333E` | Hairlines and control borders on the frame |
| `frame-hover` | `#232A35` | Hover fill on the frame |
| `on-frame` | `#FFFFFF` | Text on the frame (17.6:1) |
| `on-frame-muted` | `#C9D3E8` | Secondary text on the frame (12.4:1), and the **active-nav underline**. Ink blue on `#14181F` fails contrast, so the accent is never used on the frame. |

### Status (meaning only)

| | Background | Text | Edge |
|---|---|---|---|
| Ready / passed | `ready-bg #E6F2EC` | `ready-fg #17603B` | |
| Needs review / check | `review-bg #FBF0DC` | `review-fg #7A4A00` | `review-line #E8CF9E` |
| Flagged / failed | `flagged-bg #FBE6E4` | `flagged-fg #9B1C13` | `flagged-line #E5B3AD` |

Check squares are 8px: pass `#1E7A4C`, warn `#C9831A`, fail `#B3261E`. In the review queue's number strip,
only the **Flagged** count uses a status colour (`flagged-fg`, and only when it is above zero).

### Document preview

`preview-bg #E9ECEF` is the grey surround, and `preview-line #D5DAE0` is the page's hairline.

## Type, sizes and radii

| Token | Value | Use |
|---|---|---|
| `--font-sans` | Inter 400/500/600 | UI |
| `--font-mono` | JetBrains Mono 400/500 | Invoice references, nominal codes, timestamps |
| `--text-base` | 13px | Body and tables |
| `--text-small` | 12px | Labels and notes |
| `--text-figure` | 40px / 600 | The review queue's number strip |
| page title | 22px / 600 / -0.015em | H1 |
| header band | 24px / 600 | Supplier and amount in the invoice and portal bands |
| `--h-topbar` | 56px | Top bar (desktop) |
| `--h-contextbar` | 44px | Context bar (minimum) |
| `--h-row` | 44px | Table rows |
| `--h-row-comfortable` | 52px | The review queue's rows |
| `--h-button` / `--h-button-sm` | 36px / 32px | Buttons |
| `--h-select` | 28px | Context-bar selects |
| `--radius-chip` / `-control` / `-panel` | 2px / 3px / 4px | Chips / buttons and inputs / panels |

## Phones (390px)

- On a phone the top bar is two rows: the logo and account controls, then the navigation, which scrolls
  sideways within its own row without a visible scrollbar (`no-scrollbar`).
- Tabs do the same.
- The number strip becomes two columns.
- The invoice detail is one column, and its action bar is not sticky.
- The page itself never scrolls sideways (tested at 390px).
