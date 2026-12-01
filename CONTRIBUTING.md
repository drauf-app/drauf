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

## Item catalogue

The item catalogue (items, categories, synonyms, variants) lives as data files in `packages/catalog`. Additions and corrections are very welcome and do not require any coding.

## Translations

All user-facing strings go through i18n. German is the source language for now.

## License

By contributing, you agree that your contributions are licensed under the [AGPL-3.0](LICENSE).
