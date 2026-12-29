# Drauf item catalogue

The German base catalogue for quick-add suggestions: everyday grocery items
with their shopping category, common synonyms, an icon, and the size and
variety chips shown when adding the item.

Licensed under [CC BY-SA 4.0](LICENSE) — contributions very welcome and
require no coding.

## Format

One JSON file per shopping category in `data/`, named after the category key
(e.g. `data/fruit-vegetables.json`). Each file is an array of items:

```json
{
  "name": "Nudeln",
  "synonyms": ["Pasta"],
  "icon": "🍝",
  "sizes": ["500 g", "1 kg"],
  "varieties": ["Spaghetti", "Fusilli", "Penne", "Farfalle"]
}
```

- `name` — the common German name, singular or plural as people say it.
- `synonyms` (optional) — alternative names people type, incl. regional terms.
- `icon` — a single emoji, or `drauf:<key>` for an icon of the catalogue's own
  pack (see below).
- `sizes` (optional) — typical package sizes, each parseable as `<number> <unit>`.
- `varieties` (optional) — the variety chips (e.g. pasta shapes, apple sorts).

Names and synonyms must be unique across the whole catalogue (case- and
whitespace-insensitive); the tests in this package enforce that and the rest
of the format.

## Own icons

Some everyday items have no fitting emoji (quark, flour, oat drink, yeast …).
For those, `icons/` holds a small pack of hand-drawn SVGs, referenced as
`drauf:<file name without .svg>`. The server lists them in the icon manifest
and serves them, so every client renders them like instance icons.

Conventions, checked by the tests:

- 72×72 `viewBox`, the grid of the bundled OpenMoji line art.
- Black strokes only (`stroke="#000000"`, `fill="none"`), so clients can tint
  them with the text colour for light and dark mode.
- `stroke-width="2"`, round caps and joins.

Judge new icons at real size (18–24 px) next to the bundled ones, in light and
dark. The icons are licensed under CC BY-SA 4.0 like the data.
