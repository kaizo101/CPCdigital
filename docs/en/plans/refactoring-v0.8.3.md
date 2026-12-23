# v0.8.3 — Refactoring scope

Status: module implementation complete; final release sign-off remains open.
Behaviour changes are out of scope. Strict
pre-refactor regression gates and seeded runner integration tests are in place.
Simulation profiles, statistics and reporting, runner recording/history/bot
timing, and debug v4 schema/compaction/JSONL/download have separate modules.
The engine now delegates waiting-seat/dealer calculations, betting prices and
action queues, and showdown awards to pure modules. The bot-scoring facade
composes preflop, street, defense, PLO, risk, opponent, candidate and common
modules. The table CSS, replay bridge, result/export overlays and raise-input
state are separated; the two large bot test files are split by topic.
The dormant server has an explicit build path; Prettier checks only the new
module scope. A missing forced-fold record in exceptional bot-error recovery
was fixed separately from normal decision flow. Exact behaviour gates have
shown no drift after the code cuts completed so far.

This document specifies the technical scope of version 0.8.3, which is
deliberately kept compact in the [roadmap](../../../ROADMAP.md). All
refactorings remain behaviour-neutral. Separate reviewable commits are the
intended handoff; the working tree must be reviewed before recording them.

## Domain module boundaries

- `game.ts`: separate showdown logic, player management and betting round into
  their own modules.
- `bot-action-scoring.ts`: keep as a small public facade; move out preflop,
  NLHE postflop, PLO postflop, risk/candidate gate and shared scoring
  responsibilities. Parameters, selection limits and behaviour remain
  unchanged.
- `LocalGameRunner.ts`: separate session control, replay/history recording,
  bot timing and export integration from each other.
- `session-debug-record.ts`: separate schema, compression, JSONL codec and
  platform-specific download or respectively Android streaming; export format
  v4 and backwards compatibility remain unchanged.
- `simulation.ts`: separate calibration targets/profiles, simulation run,
  statistics/invariants and reporting so that release gates do not remain
  coupled to bot strategy.
- `TableScreen.tsx`: reduce to table orchestration and move replay, export
  and overlay control into delimited hooks or components. Only afterwards
  split `ActionButtons.tsx` along the existing rendering, amount and action
  limits.

## Tests and shared helpers

- Split the large bot tests along the new domain modules, in particular
  `bot-pipeline.test.ts` and `bot-action-scoring.test.ts`; do not move
  regressions nor replace them by broader assertions.
- Check NLHE/PLO hand evaluation for genuinely shared board, draw and
  made-hand helpers. Variant rules stay separate if they are not identical.
- `bot-params.ts` stays together as long as the file predominantly contains
  declarative configuration; size alone is not a reason to split.
- Add integration tests for the continuous Engine → `LocalGameRunner` pipeline
  from blinds to showdown.
- Cover empty state, going bust and quick session restarts as edge cases.

## Architecture and convention documentation

- After the module split, document the actual bot data flow for external
  developers using a concrete decision: public engine view and hand history,
  variant evaluation, objective context, skill-dependent perception,
  scoring/modifiers and candidate selection. Name data ownership, information
  boundaries and NLHE/PLO-specific assumptions; the short sketch in `DEV.md`
  remains only an entry point until then.
- Briefly record the amount and state conventions of the engine at the new
  module boundaries: currency unit and rounding, street total amount of a
  raise versus the additionally payable call, live pot versus winnable pot,
  main/side pot contributions and responsibility for the action order. Verify
  the description against existing types and edge case tests, do not derive it
  from identifiers alone.

## Domain cleanup required

- Remove obsolete bot files such as `bot.ts` and duplicate helpers.
- Keep the dormant `server` package clearly separated from the v1 build path
  and document its v2 interface assumptions.
- Introduce the Prettier configuration in a separate mechanical commit and add
  documented format and lint commands.
- Measure the production bundle again at the 0.8.3 cut. The starting value is
  a main chunk of **541.78 KB minified / 149.96 KB gzip** in the pre-refactor
  working-tree build (the earlier 0.8.2 measurement was 522.03 / 144.55 KB),
  with a general Vite warning threshold of 500 KB. Only split dynamically along
  domain boundaries that arise anyway and check the start/replay path in
  Electron and Android afterwards. Do not merely raise the warning threshold;
  getting below 500 KB without a measurable runtime benefit is not a release
  gate of its own.

The post-split offline client build measured **545.17 KB minified / 151.37 KB
gzip** for the main chunk on 4 October 2026. The warning remains visible;
the structural split alone did not create a useful runtime chunk boundary.
Browser start and replay-responsive smokes and an Android debug APK build
passed. A manual Electron/Android interaction pass remains part of release
sign-off, not of the behaviour-neutral module move.

Final working-tree verification on 4 October 2026: 704 active workspace tests
passed; the strict calibration and public action-trace gates each matched all
24 variant/archetype/format combinations with zero reported differences.
Production client/server builds, lint, stake invariance, responsive smoke and
the Android debug build also passed. This is not a clean-commit release gate.

On 23 December 2026, the owner reported a successful manual Android smoke
test on a POCO X7 Pro using the debug APK built from the dependency candidate
`95811e4`. ADB confirmed the installed Debug package with version code 802
and version name `0.8.2`, the metadata used before the release version bump.

## Behaviour-neutral gate

- Workspace tests, production build and stake invariance stay green after
  every structural commit.
- The deterministic 300-hand calibration snapshot remains exactly identical
  (`npm run test:refactor:calibration`); a result merely within the warning or
  error tolerances is not sufficient.
- The 20-hand-per-cell public hand-event fingerprints remain identical across
  all 24 combinations (`npm run test:refactor:actions`). A mismatch identifies
  the affected variant, archetype, format and hand index. These SHA-256
  fingerprints supplement the aggregate snapshot; they are not a substitute
  for integration tests or manual review.
- Public facades, debug format v4, replay archives and existing persistence
  data remain compatible.
- The action-derived bet-level correction is planned for 0.8.4 because it can
  change decisions; do not conceal it inside a behaviour-neutral module move.

## Licence clarity and release authenticity

- Add `SPDX-FileCopyrightText` and `SPDX-License-Identifier` notices only to
  central bot and engine files clearly owned by the project. Preserve existing
  notices and do not claim ownership of third-party material.
- Document how to sign and locally verify future release tags as a small
  release practice, not a 0.8.3 gate. Do not alter already published tags.
- Software Heritage archiving and recording the resulting SWHID are optional
  after publication, not per-release requirements or proof of authorship.

No custom bot fingerprint manifest or general AGPL evidence-monitoring workflow
is planned. Transparent forks and AGPL-compliant commercial reuse remain
permitted; no telemetry, obfuscation or runtime watermark is introduced.
