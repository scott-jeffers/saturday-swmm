# UI style guide

The Rainfall page (`frontend/src/pages/StormPage.tsx` and `components/storm/RainParts.tsx`) is the reference. Make every page look and behave like it. When a page and this guide disagree, change the page.

## Page frame

- The page area scrolls, and nothing outside it does: `h-full overflow-auto`.
- Content sits in `mx-auto max-w-6xl px-6 py-5`. A wide editor such as a table or chart may use `max-w-[1440px]`.
- Don't add a gutter that pushes content to the right. The content starts right after any section nav.
- Full-height tools (Table, Profile, Graphs) fill the height with flex (`flex h-full min-h-0 flex-col`, child `flex-1 min-h-0`). Don't use `calc(100vh - …)`.

## Header

- Use one `PageHeader` per page (or `ViewHeader` inside a sectioned page). It has a title, **one** line saying what the page is for, and actions on the right.
- The description is one sentence, about 15 words at most. Don't explain how to use the page there.
- Actions: at most one primary button, then a manual link (`ManualLink`, short label such as "In the manual"). Other actions belong in the content or in a ⋯ menu.
- Don't repeat the page title inside the first panel. If the header says "Scenarios", the panel doesn't say "Scenarios" again.

## Sections

- A page with three or more distinct sections gets a left section nav, styled like `RainNav`:
  - `w-52`, with `sideItemClass`, group labels in 11px uppercase muted text, and the 3px accent bar on the active item;
  - it becomes a row of tabs below `md`.
- Two to five peer views of one thing use `Tabs` under the header, as on Results and Simulation options.
- Never stack navigation levels. The Model setup sidebar, then a page nav, then sub-tabs is the most there should be, and a page nav plus sub-tabs is usually one too many.
- Show one section at a time. Don't make a long scroll of every panel.

## Panels and spacing

- Use `Panel` (`rounded-[var(--radius-panel)] border bg-elevated p-4`) for a group of fields. Use `FormSection` for titled groups inside one form column (12px uppercase muted title, `border-t` between sections).
- Keep 16px (`gap-4`) between panels and 12px (`gap-3`) between fields.
- For a list plus its details, use the master–detail layout (`TwoPane`): a list on the left (`minmax(19rem,23rem)`), the details on the right.
- Labels: `text-[12px] font-medium text-fg-soft`. Fields: the `field` class, `h-8`.

## Helper text

- Write at most one short line under a control: `text-[11.5px]`–`[12px] text-muted`.
- Cut anything the control already says. Move rare explanations into a tooltip or the manual.
- Don't add footers of explanatory prose. Keep the links and drop the sentence around them.
- Plain words: say "Runs", not "simulation executions". Keep SWMM terms as SWMM spells them.

## Empty and loading states

- Empty: a dashed box (`rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center`), with:
  - an icon in the page's colour;
  - one sentence saying what's missing;
  - one primary button and at most one outline button for the next step.
- Loading: `Loading…` in `text-[13px] text-muted`, never a blank panel.
- An empty state must be true. Check that the data really is empty. Don't show an empty state because a query failed or read the wrong source. Show errors as errors.

## Buttons

- `primary` is for the one main action on the page or in the dialog.
- `outline` is for secondary actions next to it.
- `ghost` is for toolbar or row actions.
- `danger` is only for confirming a delete in an `AlertDialog`.
- Size `sm` inside panels and rows, `md` in headers.
- Use sentence case and a verb first: "New scenario", "Make a design storm".

## Colour and icons

- Each area has its own icon colour (`text-ic-rain`, `text-ic-report`, …). Use it for the page's icons and empty-state icon, not for text.
- Use status colours only for status: `text-success`, `text-warning` and `text-danger`.

## Before you merge

- Screenshot the page at 1440×900 with a real example (drexel, which has scenarios, results and LID), and check the **data** as well as the layout:
  - counts match the model;
  - lists show every item;
  - comparisons work.
- Check the narrow layout (below `md`) once.
