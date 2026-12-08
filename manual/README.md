# SWMM 5 manual

The source of [saturday-swmm.com/manual](https://saturday-swmm.com/manual/): the EPA SWMM 5.2 User's Manual and the
three-volume Reference Manual (Hydrology, Hydraulics with its 2021 Addendum, Water Quality & LID), as Markdown.
It moved here from the separate swmm-manual site on Netlify.

`build.mjs` turns it into static pages in `site/manual/`, which the **Website** workflow publishes with the rest of
the site. Equations are typeset at build time with MathJax, so pages read without JavaScript; `assets/manual.js` only
adds search, the mobile menu, figure zoom and the scroll-following section list.

```sh
cd manual
npm ci
npm run build                    # writes ../site/manual (git-ignored)
cd ../site && python -m http.server 8000   # http://localhost:8000/manual/
```

The build fails if a page links to a missing page, section or image, or if a link in
`frontend/src/lib/manual.ts` (the app's manual links) doesn't land. CI runs it on every pull request.

## Editing

- **Chapters and their order:** `manuals.json`. The sidebar, overview pages, search and previous/next links come from it.
  A chapter's URL is `/manual/<manual slug>/<chapter slug>/`, and a section's is that plus `#<heading id>`.
- **Text:** `content/<Manual or Volume>/…/*.md`. Use `$…$` for inline math and `$$…$$` for display math;
  `$$…$$ (5-9)` puts the equation number on the right.
- **Images:** `content/…/images` or `media/media`, referenced from the root of `content/`, e.g. `VolumeII/media/media/image23.png`.
  Only images a page uses are published.
- **Styles:** `assets/manual.css`, using the same palette and type as `site/index.html`.

Old Netlify links such as `swmm-manual.netlify.app/#/VolumeII/sections/Chapter5-CrossSection?s=…` are forwarded
when the same hash is opened on `/manual/`.

Content is from the U.S. EPA SWMM 5 documentation (Lewis A. Rossman and co-authors), converted to Markdown. For citations use the
[official PDFs](https://www.epa.gov/water-research/storm-water-management-model-swmm).
