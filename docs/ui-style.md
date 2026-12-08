# UI style guide

The Simulation options and Water quality pages are the reference for Model setup pages, and the Rainfall page (`frontend/src/pages/StormPage.tsx`) for panels and empty states. Make every page look and behave like it. When a page and this guide disagree, change the page.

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

## Sections (required on every Model setup page)

Every Model setup page uses the same section nav as Simulation options and Water quality. Use `components/layout/SectionNav.tsx`; don't build your own.

- **Layout:** the page is `flex h-full min-h-0`. On the left is the `SectionNav` (`w-52`, `bg-elevated`, `border-r`). On the right is the scrolling content (`min-w-0 flex-1 overflow-auto`).
- **Groups:** items sit under uppercase group labels (11px, muted) that say what kind of thing is inside. Examples: "In the model" and "App"; "Pollutants" and "Land".
- **Items:** each item has an icon in the page's colour (`tone`, e.g. `text-ic-water`) and a short label. If the section holds a list, the item shows a count on the right; the count is 0 when the list is empty. The active item gets the 3px accent bar.
- **One section at a time:** the content shows only the picked section, never a long scroll. Keep the pick in the URL (`?section=` or `#id`) when the page can be linked to.
- **Header:** the content starts with a `PageHeader`, titled with the section name. Its description is one line on what that section is for.
- **Narrow screens:** below `md`, the nav becomes a scrolling row (`SectionNav` does this for you).
- **No extra levels:** no tabs inside a section that only split it further. Make them their own nav items instead. Peer views of one result, such as Results' Summary, Tables and Compare, may still use `Tabs`.
- **Small pages:** a page with only one section still uses the nav (one group, one item), so every Model setup page has the same frame.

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
