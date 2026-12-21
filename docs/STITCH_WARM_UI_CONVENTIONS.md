# Warm Stitch UI conventions

Reference for implementing the 8 screens from the Stitch project **ELHAMD ERP
Arabic Manufacturing UI**. The HTML mockups live in `screens/` (one folder per
screen). They are VISUAL references only: the React app's behavior, data and
permissions must be preserved.

## 1. Scope

- The warm design is applied **only to the 8 redesigned screens**. The rest of
  the ERP keeps the existing purple / IBM Plex theme.
- Never edit `src/index.css` (the warm tokens already exist there) and never
  change the app-wide `:root` semantic tokens.
- Do not add `<link>` tags for Google Fonts or Material Symbols. The warm fonts
  are self-hosted (`public/fonts/warm.css`); icons must be inline SVG or
  `lucide-react`.

## 2. Tokens (already defined in `src/index.css`)

Colors (each has a `dark:` counterpart):

```
light-primary / on-primary / primary-container / on-primary-container
light-secondary / on-secondary / secondary-container / on-secondary-container
light-tertiary … light-error … light-background / on-background
light-surface / surface-dim / surface-bright
light-surface-container-lowest / -low / (container) / -high / -highest
light-on-surface / surface-variant / on-surface-variant
light-outline / outline-variant / inverse-surface / inverse-on-surface
light-success … light-warning … light-info …
dark-*  (same names, dark values)
```

Spacing: `gutter-xs` 4px, `gutter-sm` 8px, `gutter-md` 12px, `gutter-lg` 16px,
`gutter-xl` 24px, `section` 32px, `page-margin` 24px.

Radii: `rounded-warm-sm` (6), `rounded-warm` (8), `rounded-warm-md` (12),
`rounded-warm-lg` (16), `rounded-warm-xl` (24).

Fonts: `font-warm-display`, `font-warm-headline`, `font-warm-title`,
`font-warm-body`, `font-warm-label`, `font-warm-mono`.

Type scale: `text-warm-display-lg`, `-display-lg-mobile`, `-headline-lg`,
`-headline-md`, `-headline-sm`, `-title-lg`, `-title-md`, `-title-sm`,
`-body-lg`, `-body-md`, `-body-sm`, `-label-lg`, `-label-md`, `-label-sm`,
`-mono-lg`, `-mono-md`, `-mono-sm`.

## 3. Class translation from the mockups

The mockup Tailwind config uses generic names that collide with the existing
app theme, so rename them when converting:

| Mockup | In the app |
| --- | --- |
| `font-display` / `headline` / `title` / `body` / `label` / `mono` | `font-warm-display` / `-headline` / `-title` / `-body` / `-label` / `-mono` |
| `text-headline-lg` (and every `text-*` token from the mockup config) | `text-warm-*` (e.g. `text-warm-headline-lg`) |
| `rounded` | `rounded-warm` |
| `rounded-sm` | `rounded-warm-sm` |
| `rounded-md` | `rounded-warm-md` |
| `rounded-lg` | `rounded-warm-lg` |
| `rounded-xl` | `rounded-warm-xl` |
| `duration-state-change` | `duration-100` |
| `duration-surface-enter` | `duration-200` |
| `duration-surface-exit` | `duration-150` |
| `ease-surface-enter` | `ease-out` |
| `ease-surface-exit` | `ease-in` |

Everything else (`px-gutter-lg`, `bg-light-surface`, `text-light-on-surface`,
`border-light-outline-variant`, `dark:*`) can be copied verbatim.

## 4. Wrapper

Every redesigned screen's outermost element gets:

```tsx
className="stitch-warm … bg-light-surface text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface"
```

`stitch-warm` only sets the Arabic font family, so nested utilities keep
working. Use `dir="rtl"` only where the mockup does.

## 5. Do not rebuild the app shell

The mockups include a sidebar + top bar because they are standalone pages. In
the app, `AppLayout` already provides the shell. Implement only the **page
content** inside it. (The login page is the exception: it lives in
`AuthLayout`, so it owns its top utility bar.)

## 6. Preserve behavior

- Keep every hook, handler, permission check, validation, toast, dialog,
  service call and loading/error state that exists today.
- Replace colors/spacing/typography and layout with the mockup's, but never
  delete a feature because the mockup does not show it. If the mockup adds a
  control the app cannot back with real data, either wire it to the real data
  or omit it and say so in your report.
- Mock numbers, names and dates in the HTML are placeholders - render the real
  record data.
- Keep existing `aria-*` labels, focus management and keyboard behavior.
- Arabic labels are the product language; keep them exactly as in the mockup
  when the feature exists.
- Numbers, document numbers, codes and money stay bidi-isolated
  (`<bdi dir="ltr">`, `dir="ltr"`, `tabular-nums`) inside RTL text.
- Status must never be conveyed by color alone: keep/adapt text labels and
  icons.
- Both light and dark variants: include the mockup's `dark:` classes.

## 7. Responsiveness

Keep the mockup's breakpoints and column ladders. Tables that overflow must
scroll horizontally inside their own container (`overflow-x-auto`), never the
page. Touch targets stay >= 44px where the mockup uses them.

## 8. Verification (required)

Run for the touched files:

```
npx tsc --noEmit
npx eslint <touched files>
npx vitest run --project unit <related test files>
```

Vitest MUST be run with `--project unit` (the emulator project is blocked by
the Firestore I/O gate). If a test asserts old copy/layout that the redesign
intentionally changes, update the assertion to the new UI without weakening
what it verifies.

## 9. Report

When done, report: files created/changed, screens covered, what was intentionally
omitted (with reason), and the exact verification commands/results.
