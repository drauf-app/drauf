# Contributing to Drauf

Thanks for your interest! The project is in an early stage; please open an issue to discuss larger changes before you start.

## Workflow

1. Fork the repository and create a branch from `main` (`feat/…`, `fix/…`, `docs/…`).
2. Keep pull requests small and focused on one change.
3. Use [Conventional Commits](https://www.conventionalcommits.org/) for commit messages (`feat: add store sorting`).
4. Make sure tests and linting pass before you open the pull request.

## Developer Certificate of Origin

All commits must be signed off under the [Developer Certificate of Origin 1.1](https://developercertificate.org/).
By signing off, you confirm that you wrote the change or have the right to submit it under the project's license.

```bash
git commit -s -m "feat: your change"
```

This adds a line like `Signed-off-by: Jane Doe <jane@example.com>` to the commit. Pull requests with unsigned commits cannot be merged.

## Dependencies

pnpm refuses package versions published less than 7 days ago
(`minimumReleaseAge` in `pnpm-workspace.yaml`), so a hijacked release has
time to be caught before it reaches the lockfile. If you really need a newer
version sooner, add the exact `name@version` to `minimumReleaseAgeExclude`
and say why in the pull request. CI fails on high or critical advisories in
production dependencies (`pnpm audit --prod --audit-level high`).
Dependabot proposes grouped updates weekly.

## Web UI

The web app is moving, one screen at a time, from hand-written components
and `apps/web/src/styles.css` to [shadcn/ui](https://ui.shadcn.com) on
[Base UI](https://base-ui.com), styled with Tailwind CSS v4. New UI should use
the components in `apps/web/src/components/ui/`.

- **Look:** close to the iOS app. Touch targets are 44px on touch screens,
  form fields use 16px text on phones (iOS Safari zooms in on anything
  smaller), and selects stay native so phones show their own picker.
- **Colours** come from the tokens in `styles.css` (`--accent`, `--surface`,
  …), mapped onto shadcn's names in `apps/web/src/tailwind.css`. Dark mode
  follows the system setting; there is no `dark` class.
- **Stylesheets:** `tailwind.css` is the entry. Until the last screen has
  migrated, Tailwind's global reset (Preflight) stays off and `styles.css`
  sits in its own lower layer, so screens not yet migrated look as before.
  Without Preflight, elements keep the browser's border defaults: give every
  border a colour (`border border-border`, not just `border`), and clear the
  other sides before a dashed or one-sided border (`border-0 border-t
  border-dashed`). `divide-*` doesn't work yet; put the border on the rows.

Adding a component with the shadcn CLI copies its source into
`components/ui/`. Review everything it writes before committing:

```bash
cd apps/web
pnpm dlx shadcn@4.23.0 add <component>
```

- Replace `lucide-react` imports with icons from `components/icons.tsx`
  (no icon packs, no web fonts).
- Import `cn` from `@/lib/utils`; the CLI may add a `cn` package instead.
  Remove it, along with any other package you didn't ask for.
- Pin every new dependency exactly and run `pnpm exec biome check --write`
  on the new files.

### Checking UI changes in a browser

Tests run in jsdom and can't tell whether CSS is missing or broken, so check
visual changes with real screenshots. The script takes iPhone-sized
screenshots, light and dark, of the list page, the store menu, the entry
editor and the quick-add drawer. It runs on a throwaway database with demo
data and also reports external requests, CSP violations and console errors.

```bash
pnpm build
pnpm screenshots capture before        # on main
pnpm screenshots capture after         # on your branch, after pnpm build
pnpm screenshots compare before after  # pixel diff with the changed regions
```

Screenshots land in `screenshots/` (not committed). The script needs Google
Chrome or Chromium; set `CHROME_PATH` if it isn't found.

## Item catalogue

The item catalogue (items, categories, synonyms, variants) lives as data files in `packages/catalog`. Additions and corrections are very welcome and do not require any coding.

## Translations

All user-facing strings go through i18n. German is the source language for now.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](LICENSE).
