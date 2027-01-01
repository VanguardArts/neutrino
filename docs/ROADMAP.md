# Neutrino — Roadmap to a flagship player

> **Frozen on 2027-01-01.** Neutrino is feature complete, and this list is kept
> as a record, not as a plan. Open items may still be picked up if they fix a
> bug, a security problem or support for a new system version.

Derived from [`CODE_REVIEW.md`](CODE_REVIEW.md). Items are ordered by value per
unit of risk. Scope: **S** < 1 day, **M** 1–3 days, **L** about a week,
**XL** more than a week. Items already done on the `review/flagship-hardening`
branch are listed at the end.

---

## A. Quick wins (low risk, high value)

| # | What | Why | Scope | Risk |
|---|------|-----|-------|------|
| Q1 | Remove the unused `tauri-plugin-fs`, `-opener`, and `-os` crates and npm packages | Their IPC grants are already removed. Dropping them shrinks the binary and the supply-chain surface. | S | Low. Check that nothing calls them first (nothing does today). |
| Q2 | `cargo audit` + `npm audit --omit=dev` (or `cargo deny`) in CI | Catch vulnerable dependencies. | S | Low. Can be noisy, so start non-blocking. |
| Q3 | Debounce `storeSet` in `usePersistedSettings` (about 300 ms) | Dragging the EQ or pre-amp sliders writes to SQLite on every input event. | S | Low |
| Q4 | Reset the analyzer's sample rate on gapless transitions (M7) | The visualizer is mis-scaled after a sample-rate change. | S | Low. Needs a hook in `state()` or a per-source rate in the tap. |
| Q5 **[done]** | Trim consumed entries from `Player::queue` (M12) | Unbounded growth during long sessions. | S | Low. The index maths must stay consistent. |
| Q6 | WavPack below 16 bits: scale up (L2) | 8-bit files play very quietly. | S | Low |
| Q7 | Focus trap and focus restore for modals; suppress the global Space shortcut while a modal is open | Accessibility, and avoids surprise pauses. | S | Low |
| Q8 | Add a `PRAGMA journal_mode=WAL` and `busy_timeout` to the store | Robustness against corruption on crash. | S | Low. Creates `-wal`/`-shm` files next to the DB. |
| Q9 | Prune the artwork cache (LRU or on startup), and key it by path + mtime (L4) | Disk growth; stale art after edits. | S | Low |

## B. Larger refactors

| # | What | Why | Scope | Risk |
|---|------|-----|-------|------|
| R1 **[done]** | **Move decoding off the player lock and off the main thread.** Make `play`/`enqueue_next` `async`, build the source on a blocking thread, then lock only to swap it in. Add a "load generation" token so a slow, stale load cannot replace a newer one. | Removes the remaining UI freezes (H1). This is the biggest perceived-quality win. | M | Medium. Ordering of rapid next/prev clicks has to be designed (latest-wins token). |
| R2 | **Streaming decoders for Opus, WavPack, and APE** (implement `Source` over the packet readers instead of `decode_all`) | Memory (H2) and time-to-first-sound. | L | Medium. Seek support per format; `ape-decoder` and `wavicle` may need frame-level APIs. |
| R3 **[done]** | **Persistent library index**: store scanned tracks (path, mtime, size, tags) in SQLite and rescan incrementally | Instant startup for large libraries. Unlocks sorting by album or year and smart playlists. | L | Medium. Schema migrations must start now (`PRAGMA user_version`). |
| R4 | **Playback state machine in Rust**: move queue, mode, and next/prev planning into the backend and push state changes as events instead of 500 ms polling | Fixes the races (M8). OS media keys work with the window hidden. Removes the ref-mirroring pattern. | XL | High. Touches gapless, media keys, and UI. Needs a design review. *Design decision required.* |
| R5 **[done]** | **Virtualized track list** (`@tanstack/react-virtual` or a small custom one) | Large libraries (10k+) render in constant time. | M | Low–Medium. Keyboard selection and scroll-into-view need care. |
| R6 | **EQ headroom / pre-amp and EQ-aware visualizer tap** (M10), plus a lock-free gains hand-off (M11) | Clipping at +12 dB; real-time safety. | M | Medium. Changes the sound, so it needs a user-facing setting. *Design decision required.* |
| R7 **[done]** | **Atomic tag writes**: write to a temp copy, fsync, rename; refuse or defer while the file is playing (M9) | Data safety. | M | Medium. Cross-device temp dirs, Windows rename semantics. |
| R8 | **Audio-thread error channel**: surface "file disappeared / decode failed mid-stream" as an event and toast | No silent track truncation. | M | Low–Medium |
| R9 | **Global store for playback/UI state** (`useSyncExternalStore` or Zustand) | Removes about 20 mirror refs and stale-closure bugs. | M | Medium |
| R10 | **i18n** (`i18next`, or a small typed message catalogue) with all UI strings extracted | Accessibility and adoption. | M | Low |
| R11 | **End-to-end smoke tests** (`tauri-driver` + WebdriverIO on Linux CI) covering scan, play, next, and edit-tags on fixture files | Catches IPC contract breaks the unit tests can't. | L | Medium. CI needs an audio sink (use a null/dummy cpal host). |
| R12 | **Non-UTF-8 path support** (carry `OsString`/bytes across IPC, L3) | Correctness on Linux. | M | Medium. IPC type change. |
| R13 | Code signing and notarization (macOS), Authenticode (Windows), and an updater | Install trust and frictionless updates. | L | Medium. Needs certificates (an org decision). |

## C. Suggested order

1. Q1–Q3, Q7 (one PR each).
2. R1. It needs only a small design decision (latest-wins token), which I
   recommend.
3. R5 and R3 together (a large-library experience).
4. R2, R7, and R8 (robustness).
5. R4 and R6 after a design discussion.
6. R10, R11, R12, R13.

---

## Done on `review/flagship-hardening`

* `App.tsx` split into feature components and hooks, with behaviour identical.
* Error boundary, toast notifications, and structured `AppError` from every
  command; no more silent `.catch(() => {})`.
* Rust unit tests for pure logic; Vitest for the frontend helpers.
* CI: `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test`, ESLint,
  Prettier, Vitest.
* CHANGELOG, CONTRIBUTING, ARCHITECTURE.
* Narrowed capabilities; canonicalized and validated paths.
* Bug fixes: C1, C2, H3–H6, M1–M5, L1, L5, and L8, plus part of H1 (the
  I/O-only commands now run on the async runtime).
