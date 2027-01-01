# Contributing to Neutrino

Thanks for helping. Neutrino is GPL-3.0-or-later, and by contributing you
agree that your contribution is licensed the same way.

## Setup

Prerequisites, the Linux system packages, and the dev/build commands are
listed in the [README](README.md#️-building-from-source). In short:

```bash
npm install
npm run tauri:dev
```

## What we accept

Neutrino is feature complete, so new features are not being added. Fixes for
bugs, security problems and new system versions are welcome. Open an issue
first for anything larger than a small fix.

Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) before making larger
changes. [`docs/ROADMAP.md`](docs/ROADMAP.md) is frozen and kept as a record.

## Before you open a pull request

CI runs all of these, so run them locally first:

```bash
# Frontend
npm run format:check   # Prettier (npm run format to fix)
npm run lint           # ESLint
npm test               # Vitest
npm run build          # tsc + vite build (also needed before cargo)

# Backend (from src-tauri/)
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
cargo test
```

`npm run check` runs the whole frontend set.

## Guidelines

- **Branches and commits.** Work on a branch, never directly on `main`. Use
  [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`,
  `fix:`, `perf:`, `refactor:`, `docs:`, `ci:`, `chore:`). Keep each commit
  to one logical change, and make sure it builds and passes its tests on its
  own.
- **Changelog.** Add an entry under `[Unreleased]` in `CHANGELOG.md` for any
  user-visible change.
- **Tests.** Put pure logic in testable functions: `src/lib/*.ts` with a
  `*.test.ts` next to it, and `#[cfg(test)] mod tests` in Rust. New bug fixes
  should come with a test that fails without the fix.
- **Errors.** Never swallow failures with `.catch(() => {})`. Route them
  through `reportError(context, err)` (from `useToast()` or a hook
  parameter). On the Rust side, return `AppError` from commands with the
  right `ErrorKind`.
- **Paths from the webview.** Pass them through
  `paths::resolve_audio_file` / `paths::resolve_dir` before using them.
  Custom commands are not covered by Tauri capability scopes.
- **Blocking work.** Commands that touch the filesystem should be `async`
  and use the `blocking()` helper in `commands.rs`. Synchronous commands run
  on the main thread.
- **Audio thread.** Code inside `Source::next()` (decoder, tap, EQ, gain)
  runs once per sample. Do not allocate, shift buffers, or do per-sample
  work that does not need to happen per sample.
- **Capabilities.** Grant only the specific permission a feature needs in
  `src-tauri/capabilities/default.json`, never a plugin's `:default` set.
- **Accessibility.** Interactive elements must be focusable buttons or inputs
  with labels. Toggles need `aria-pressed`, and dialogs need `role="dialog"`
  and a label.
- **Privacy.** Neutrino is local-first: no telemetry and no accounts. The
  only network request allowed is the opt-out update check against GitHub
  Releases. Don't add others.

## Releasing (maintainers)

1. Bump the version in `package.json`, `src-tauri/Cargo.toml`, and
   `src-tauri/tauri.conf.json`.
2. Move `[Unreleased]` in `CHANGELOG.md` to the new version and date.
3. Tag `vX.Y.Z` on `main` and push the tag. `release.yml` builds and
   signs the installers and `latest.json` into a draft, and publishes it only
   when every platform is complete. That makes the **Update** button appear in
   installed copies.

### Updater signing key

Updates are signed with a minisign key. The public key is
`plugins.updater.pubkey` in `src-tauri/tauri.conf.json`. The private key
is stored only as the `TAURI_SIGNING_PRIVATE_KEY` repository secret (with
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if it has one) and in the
maintainers' offline backup. **If the private key is lost, installed copies
can never be updated in-app again.** A new key would have to ship in a
release that users install by hand. Never commit the key.

A local release build (`npm run tauri:build`) needs the key in the
environment:
`TAURI_SIGNING_PRIVATE_KEY="$(cat path/to/neutrino-updater.key)"`.
