# Releasing

1. Bump `version` in `package.json` and `src/version.ts` (a test checks they match) and add a section
   to `CHANGELOG.md`.
2. Commit, push, and wait for CI.
3. Publish a GitHub release whose tag is the version (`v0.2.0` or `0.2.0`).

The `Release` workflow tests, builds and publishes to npm through trusted publishing (package
`fixtureodds`, publisher: this repository, workflow `release.yml`, environment `npm`), with
provenance. No token is stored in the repository.
