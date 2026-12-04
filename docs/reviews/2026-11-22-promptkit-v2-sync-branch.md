<a id="REVIEW-2026-11-22-promptkit-v2-sync-branch"></a>
# Senior Code Review: The `chore/promptkit-v2-sync` Branch

- **Review ID**: `REVIEW-2026-11-22-promptkit-v2-sync-branch`
- **Review Status**: `complete`
- **Resolved Diff Reference**: **branch review mode** — `git diff 4d06e7a...f0b413e` (34 files,
  +6,618 / −1,774). Fixed point `origin/main` = `4d06e7acd95ec9405858a1d372c7f00597e4ff95`; reviewed
  revision `HEAD` = `f0b413e2d5bdf44b0d8333700348143b3db25093`; merge base
  `e595ec1adea866a63100e10ca040d637d5b5f6b8`. `scripts/check-synthetic-base.sh` →
  `SYNTHETIC_BASE|OK|f0b413e…|carried-by=refs/heads/chore/promptkit-v2-sync` (exit 0), so the branch
  diff is meaningful and no synthetic workspace commit is in the range.
- **Canonical Task Record**:
  [`TASK-api-suite-hardening`](../tasks/2026-11-19-api-suite-hardening.md#TASK-api-suite-hardening)
  (closed `completed`), with [`TASK-ci-runtime-reduction`](../tasks/2026-10-23-ci-runtime-reduction.md#TASK-ci-runtime-reduction)
  and [`TASK-promptkit-v2-3-upgrade`](../tasks/2026-11-19-promptkit-v2-3-upgrade.md#TASK-promptkit-v2-3-upgrade)
  as the other two records whose work rides in the same range.
- **Ceremony Level**: `Level 2 (Controlled Work)` — the reviewed diff rewrites the harness that *is*
  the merge gate, and the branch carries schema-adjacent, auth-adjacent test infrastructure.
- **Authority**: this report records findings and recommendations only. It does not edit source and
  does not authorize commit, push, PR, merge, release, or rollback.

---

## Executive Summary

- **Overall Verdict**: **Changes Requested** — the harness rewrite is materially better than what it
  replaced, but its headline guarantee is unreachable on the path the branch actually uses, one
  lifecycle edge it claims to have closed is still open, and three governance documents now disagree
  with the tree on numbers a reviewer would trust.
- **Spec Fidelity**: **Missing Requirements** — AC-11's evidence cannot see the workflow change that
  contradicts it; the "missing key now fails loudly" claim holds only under `globalSetup`; the
  orphan-free guarantee covers the shared config but not the direct single-file path.
- **Technical Standards**: **Minor Code Smells** — no security defect, no destructive operation, and no
  weakened assertion in the reviewed code. The defects are one unreachable error path, one leaked child
  handle, one duplicated probe, and documentation that has drifted from the tree.

**Gates executed this turn** (`HEAD` = `f0b413e`, tree clean, `git status --porcelain` → 0 lines):

| Gate | Command | Exit | Result |
| :--- | :--- | :--- | :--- |
| Typecheck | `npm run typecheck` | 0 | `✓ Types generated successfully` |
| Lint | `npm run lint` | 0 | no output (clean) |
| Reference integrity | `bash .promptkit/scripts/validate-references.sh --strict` | 0 | `✅ All references valid!` |
| Execution control | `bash .promptkit/scripts/validate-execution-control.sh` | 0 | `VALID\|RECORDS=6\|ROOT=.` |
| Doctor | `bash .promptkit/scripts/check-doctor.sh` | **1** | one non-OK row: `version STALE(+36)` |
| API suite | `npm run test:api` | 0 | 14 files / 84 tests, 98.03 s, `Ready in` × 1 |
| Broad suite | `npm test` | **1** | 2 failed / 65 passed files, 6 failed / 668 passed (674), 35.02 s |

`check-doctor` exit 1 is **not** a defect in this diff: the single non-OK row is
`version STALE(+36) engine v2.3.0 is 36 commit(s) behind refs/remotes/origin/main`, which is the
accepted consequence of pinning the release tag `v2.3.0` (`52adbe1`) rather than upstream head — the
pin is deliberate and documented in
[`PLAN-promptkit-v2-3-upgrade`](../specs/2026-11-19-spec-promptkit-v2-3-upgrade.md#PLAN-promptkit-v2-3-upgrade).
Every other row reports `OK` or `SKIP`.

The broad suite's 6 failures are the pre-existing `tenancy.test.ts` / `rls-user-data-tables.test.ts`
assertions on `42501` / `22P02`; the failure *set* is unchanged from the branch base, which is what
AC-13 asks for. The *counts* in the governance documents are not unchanged, and that is I6.

---

## Axis 1: Spec Fidelity

### Missing / Partial Requirements

#### ⚠️ F1 — AC-11's evidence is a working-tree status, so it cannot see the workflow change that falsifies it

AC-11 (`docs/tasks/2026-11-19-api-suite-hardening.md:86-88`) states *"No test body, assertion, budget,
threshold, or workflow file changed"* and its evidence is:

> `git status --porcelain` — no path under `.github/workflows/`, no existing `*.test.ts` modified …

`git status --porcelain` reports the **working tree**, which is empty at `HEAD` by construction. It
cannot observe a change that is already committed. Measured this turn:

```text
git diff --stat origin/main...HEAD -- .github/workflows/test.yml
 .github/workflows/test.yml | 50 ++++++++++++++++++++++++++++++++++++++++--------
 1 file changed, 46 insertions(+), 4 deletions(-)
```

The only commit in range touching that file is `560ebde ci(workflow): stop re-downloading browsers and
booting unused services`. So the AC as written is **false for the branch** and **true for `544081d`
alone** — the evidence was scoped to a working tree while the claim was scoped to a branch.

This is a wording/evidence defect, not a wrong change: the workflow edit is correct, is owned by
`TASK-ci-runtime-reduction` (`docs/tasks/2026-10-23-ci-runtime-reduction.md:92` — Execution State
`awaiting_review`), and its own non-goals explicitly allow it. The problem is that the hardening
spec's Scope Boundary (`docs/specs/2026-11-19-spec-api-suite-hardening.md:41-44`) says *"No … workflow
YAML"* and its Goal **G5** repeats *"No test body, assertion, budget, threshold, or workflow file
changes"*, so a reviewer checking G5 against the branch gets a red result with no record explaining it.

- **Impact**: a reader cannot tell whether the workflow change was authorized or smuggled in.
- **Recommendation**: restate AC-11/G5 as scoped to `544081d` (`git diff 544081d^...544081d`), and add
  one line to the spec noting that `560ebde` rides in the same branch under its own record.

#### ⚠️ F2 — the hardening's central guarantee is unreachable on the path the suite actually uses

`resolveSpawnEnv` (`tests/integration/api/server-process.ts:338-357`) throws a named, actionable error
when `NEXT_PUBLIC_SUPABASE_ANON_KEY` is absent, and its docstring says the harness *"no longer
substitutes a local-development key"*. That is true of `server-process.ts`. It is **not** true of the
suite:

```text
tests/integration/api/fixtures.ts:63-65
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24i…';

tests/integration/api/fixtures.ts:76-77
process.env.NEXT_PUBLIC_SUPABASE_URL ??= SUPABASE_URL;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= SUPABASE_ANON_KEY;
```

All 13 API test files import `./fixtures` (`grep -rln "from './fixtures" tests/integration/api/` → 13),
and ES module evaluation runs the import before any `beforeAll`. So on the owned/single-file path the
key is already back in `process.env` when `startApiServer` reaches `resolveSpawnEnv` — the named error
is **dead code there**. It fires only under `globalSetup`, which imports `./server-process.js` alone
(`tests/integration/api/global-setup.ts`), i.e. only for the full `npm run test:api` lane.

Net effect: the fix removed the substitution from one module and left an identical one in the module
every test file imports. The behaviour a developer sees — "I never set an anon key and my single-file
run worked anyway" — is unchanged from before the hardening.

- **Impact**: the one failure mode the spec set out to make loud (G1/G2 family) still fails silently on
  the path a developer uses while iterating.
- **Recommendation**: delete the `??` fallback and the two `??=` assignments in `fixtures.ts`, keeping
  only the collection-time loud fail it already documents at `fixtures.ts:79-82`; `resolveSpawnEnv`
  then owns the contract end to end. See `SIMPLIFICATION-REVIEW-2026-11-22-promptkit-v2-sync-branch-002`.

#### ⚠️ F3 — AC-5's "no orphan" guarantee does not cover the direct single-file path

AC-5 claims *"An interrupted run leaves no orphan and no owned log"*, and AC-4 claims *"stop() returns
only after the child is gone"*. Both are true of the shared-config path and **false** of the owned path:

```text
tests/integration/api/test-server.ts:184-194
const server = await spawnNextDev({ port: API_TEST_PORT, logPath: ownedLogPath });
ownedServer = server;
…
try {
  await waitForReady(apiOrigin, server.child, ownedLogPath, 30_000);
} catch (error) {
  ownedServer = undefined;
  throw error;
}
```

The `catch` clears the module-level handle **without** calling `server.stop()`, so the later
`stopApiServer()` (`test-server.ts:205-213`) finds `ownedServer === undefined` and no-ops. And
`installSignalCleanup` (`global-setup.ts:59`) is installed only by `globalSetup` — the owned path has no
SIGINT/SIGTERM handler at all.

Compare the shared path, which does it correctly in all three places:
`global-setup.ts:133-140` (`removeSignalCleanup(); await server.stop(); fail(…)`),
`global-setup.ts:155-158` (confirmSurvived failure), and `global-setup.ts:181-182` (teardown).

- **Impact**: a readiness failure on a direct `npx vitest run <one-file>` leaks a `next dev` holding
  `:3101` until `waitForReady`'s own deadline SIGKILLs it (`server-process.ts:571`); an interrupt on
  that path leaks it indefinitely — exactly the orphan class S2 was raised to close.
- **Recommendation**: mirror the shared path — `catch { ownedServer?.child; await server.stop(); throw error; }`
  and install the same signal cleanup around the owned spawn.

### Scope Creep / Unrequested Behavior

Three concerns ride in this range outside the hardening spec's Scope Boundary. Each is **individually
justified**; the finding is that only one of them has a record that says so.

1. **`.github/workflows/test.yml` (46/4, commit `560ebde`)** — six excluded Supabase services, a
   Playwright version probe + `actions/cache@v4` restore, and deletion of the `Stop Supabase` step.
   Covered by `TASK-ci-runtime-reduction` (`awaiting_review`), whose AC-1–AC-4/AC-6 are all
   `Pending - requires a post-merge CI run`. **Recorded, so not creep — but the hardening record's
   AC-11 asserts the opposite (F1).**
2. **`package.json` + `package-lock.json` (`81fdd3c`, +740/−113)** — `drizzle-orm ^0.36.4 → ^0.45.4`,
   `vitest ^5.0.0 → ^5.0.5`. This commit has **no spec, no Task Record, and no review**; it is cited
   only as a *branch base* in two older documents
   (`docs/specs/2026-10-23-spec-promptkit-v2-migration.md:69`, `:115-117`;
   `docs/reviews/2026-10-23-promptkit-v2-migration-plan-review.md:125`, `:131`). Eleven
   `from 'drizzle-orm` imports exist in the tree, so the upgrade has real surface. The hardening spec's
   non-goal *"No new dependency, and no version change to Vitest or Next"* is contradicted by it.
   **Unrecorded — see S5.**
3. **`docs/STATE.md` compaction (`c80b5be`, 6 insertions / 1,082 deletions)** — replaces the 1,087-line
   §8 block with a four-row table plus a `git log --follow` pointer. `origin/main` solved the same
   problem differently and non-destructively. **This is I5.**

### Implementation Discrepancies

#### ⚠️ F4 — `docs/STATE.md` §3A states a verification status that today's measurements falsify

`docs/STATE.md:723` reads:

> … `npm test` keeps exactly the 6 pre-existing Drizzle/RLS failures (130 database-backed files skip
> because the local Supabase stack cannot publish ports on this host). `npm run test:api` was last
> measured green (14 files / 84 tests, one boot) on 2026-11-19 while the database was reachable and
> **cannot be re-measured today**.

Measured this turn, on this host: `npm run test:api` → **14 files / 84 tests passed, 98.03 s, exit 0**
(third green full run of the day, after 95.54 s green and one 176.55 s run that failed the `sync`
rate-limit case); `npm test` → **2 failed / 65 passed files, 6 failed / 668 passed (674), 0 skipped in
the DB lane**. The database is reachable — the stack needed
`docker start supabase_kong_ppl-fitness-tracker` after `npm run db:up` reported a false
"already running", and nothing else.

So the projection asserts two things that are no longer true: that the API lane cannot be re-measured,
and that 130 files skip because Supabase is unreachable. `docs/STATE.md:263` still carries
`Last Updated: 2026-11-19`, and §8 (`docs/STATE.md:1574-1581`) has **no row for `544081d` or
`f0b413e`** — the top row is still the v2.3.0 upgrade.

- **Impact**: the one place a fresh agent is told to read for state says the merge gate is unmeasurable
  when it is measurable and green, and omits the two commits that closed the task.
- **Recommendation**: restate §3A's Verification Status from this turn's numbers, and add the §8 row.

#### ⚠️ F5 — AC-13's numbers disagree in three documents, and one of them is still the pre-change set

| Source | `Test Files` | `Tests` |
| :--- | :--- | :--- |
| `docs/specs/2026-11-19-spec-api-suite-hardening.md:377` (AC-13 row) | — | "632/638 unchanged" |
| `docs/tasks/2026-11-19-api-suite-hardening.md:94` (2026-11-19) | 2 failed / 65 passed (67) | 6 failed / 663 passed (669) |
| `docs/tasks/2026-11-19-api-suite-hardening.md:95` (2026-11-20 re-measure) | 15 failed / 52 passed (67) | 6 failed / 538 passed / 130 skipped (674) |
| **measured 2026-11-22 (this turn)** | **2 failed / 65 passed (67)** | **6 failed / 668 passed (674)** |

The record's own `:169` summary says *"totals moved from 632/638 to 663/669 because this change adds
31 unit tests"*, and the same record at `:156` says the unit suite is **36** tests
(`grep -c "  it(" tests/unit/infra/api-harness.test.ts` → 36), while
`docs/specs/2026-11-19-spec-api-suite-hardening.md:340` still says *"31 tests"*. AC-14 claims the
documents *agree* on AC numbering and evidence; they agree on numbering and disagree on every count.

- **Impact**: AC-13 passes on substance (same 6 failures, no new one) and fails on documentation. A
  reviewer cannot reconcile 632, 663, 538 and 668 without re-running the lane.
- **Recommendation**: make the spec §7 AC-13 row cite the record instead of restating a number, and fix
  `31` → `36` in the spec's §4.8 note.

---

## Axis 2: Standards & Code Quality

### Accidental Data Loss Audit (mandatory)

**Result: no data-loss risk in code.** Enumerated over the full 34-file diff:

- No `DROP TABLE`, `DROP COLUMN`, `TRUNCATE`, unbounded `DELETE`, bucket purge, or migration in the
  range (`git diff --name-only origin/main...HEAD -- supabase/ db/` → empty).
- Destructive primitives in the reviewed harness are bounded to `test-results/`:
  `removeServerManifest` (unlinks one manifest path), `truncateFile`, `pruneStaleOwnedLogs` (regex
  `^api-server-owned-(\d+)\.log$`), and `process.kill(-pid)` scoped to a child this process spawned.
- `.gitignore:9-10` ignores `test-results/` and `playwright-report/`, so none of that is tracked.
- No in-code `git reset --hard`, `git checkout .`, or `rm -rf` outside the guarded paths.
- `git diff origin/main...HEAD | grep -c '^+.*TODO\|^+.*FIXME'` → **0**.

**Documentation data loss, however, is real** — see I5. It is not a code-audit item, but it is the one
place in this branch where information that existed upstream no longer exists here.

### 🚨 [BLOCKING] — none

No blocking defect exists in the reviewed code. The harness runs the suite it claims to run: 14 files /
84 tests execute, one `Ready in` line appears in `test-results/api-server.log`, and no listener
survives on `:3101`. The verdict is Changes Requested on **evidence and documentation integrity**, not
on a broken gate.

### ⚠️ [IMPORTANT]

#### I1 — `fixtures.ts` still substitutes the development anon key, defeating `resolveSpawnEnv`

Full analysis at F2. This is the highest-value item in the report because it is the only finding where
the shipped fix and the shipped claim diverge on the path developers actually use.

#### I2 — the owned path leaks its child on a readiness failure and has no signal cleanup

Full analysis at F3. `tests/integration/api/test-server.ts:191-193` clears the handle instead of
stopping the child; `global-setup.ts:59`'s cleanup is never installed on that path.

#### I3 — `scripts/preflight.ts` never checks the preconditions the harness now hard-requires

`scripts/preflight.ts` validates, in order: the owner connection on `:54322` (`:56`), the app-role
connection via `DATABASE_URL` (`:73`), that the app-role password matches the migration literal
(`:92`), and GoTrue reachability (`:108`). It never reads `NEXT_PUBLIC_SUPABASE_ANON_KEY` or
`NEXT_PUBLIC_APP_URL` — `grep -i 'anon\|APP_URL' scripts/preflight.ts` returns nothing but the two
banner lines (`:117`, `:120`).

That was acceptable before this change. It is not acceptable after it: `resolveSpawnEnv` made the anon
key a hard precondition of the API lane, and `npm run test:api` loads `.env.local` with
`--env-file-if-exists` (silently), so the only gate that exists to separate "environment is broken"
from "code is broken" will print:

> `Preflight green. npm run test:api results can be trusted as code signal.`

and `test:api` then dies in `globalSetup`. That is precisely the environment-vs-code conflation
preflight was written to prevent. CI is unaffected (the key is supplied at job level,
`.github/workflows/test.yml:82`), so this is a local-only trap — which makes it more likely to be hit.

- **Recommendation**: add a fifth preflight check that asserts `NEXT_PUBLIC_SUPABASE_ANON_KEY` and
  `NEXT_PUBLIC_APP_URL` are present, with the same `?? 'http://127.0.0.1:54321'`-style defaults the
  harness applies. Cheap, and it closes the loop F2/I1 opens.

#### I4 — `docs/STATE.md` §3A is stale in two falsifiable ways

Full analysis at F4: `cannot be re-measured today` and the 130-skip rationale are both false this turn,
`Last Updated` is still 2026-11-19, and §8 has no row for the two commits that closed the task.

#### I5 — the branch's `docs/STATE.md` compaction deletes history that `origin/main` preserved in an archive

`origin/main` solved the 526 KB / ~132k-token `STATE.md` problem with commit
`378a5cc docs(state): split live tracker from dated archive`: keep sections 1–9 as a compact live
projection and move dated narratives, completed breakdowns, closed blockers, and the full session log
**verbatim** into `docs/STATE-ARCHIVE.md` (2,724 lines / 514,205 bytes), with `#item-N` anchors for all
57 queued actions. `docs/STATE.md` on main is 188 lines.

This branch instead ran `c80b5be` (6 insertions / 1,082 deletions) and points at git history:

> Older session rows are preserved in git history: `git log --follow -- docs/STATE.md`. — `docs/STATE.md:1581`

`git merge-base --is-ancestor 378a5cc HEAD` → **NO**, so the branch never saw that decision. Measured
loss (rows present in `origin/main`'s archive, absent from the branch tree): `Owner + Kiro | Codebase
review` → archive 1 / branch 0; `Flagged that Next 14 + React 19 is invalid` → archive 1 / branch 0;
`Acme Dashboa` → archive 1 / branch 0.

`git diff --numstat origin/main...HEAD -- docs/STATE.md` → **56 / 1131**, and `git merge-tree` reports
**3 conflict markers, all in `docs/STATE.md`** — the branch is 2 behind / 16 ahead.

- **Impact**: merging as-is silently keeps the destructive version, and a pointer to git history is a
  weaker guarantee than a file a reviewer can read and grep (and it is the same
  "green from a weaker definition" pattern the source review flagged in F3).
- **Recommendation**: resolve the merge in favour of main's structure — adopt `STATE-ARCHIVE.md` and
  re-apply this branch's §3A/§8 edits on top of the 188-line live file. That also removes the only
  merge conflict in the branch.

#### I6 — AC-13's counts disagree across three documents

Full analysis at F5.

#### I7 — stale "still complete / still pending" text in four files

- `.github/workflows/test.yml:124-127` still carries *"Merge note: if this lands alongside the branch
  that adds the API-suite step, the two touch the same region of this file … keep this step directly
  after `npm ci`"* — but that step now exists at `:168`, in this same branch.
- `docs/reviews/2026-11-19-api-suite-shared-server.md:6` is still `Review Status: complete` although
  every finding it raised was remediated in `544081d`, and its line citations describe the pre-fix tree
  (e.g. `:121` cites `global-setup.ts:82-90` for *"the freshness guard is a 250 ms sleep"*; the guard is
  now `confirmSurvived` at `global-setup.ts:154`). Same `complete` in
  `docs/reviews/2026-10-23-promptkit-v2-migration-plan-review.md:6` and
  `docs/reviews/2026-09-21-m4-28-slice-b-batch-fan-out.md:5`.
- **Recommendation**: `superseded` is the honest status for a review whose findings were all fixed; the
  workflow merge note can go.

### Diagnostics Evidence (from Step 2a)

**`not measured`** — `PROMPTKIT.md` declares no `LSP Enabled` and no `Evidence Source: tsc-cli` key
(`grep -i 'lsp\|evidence source\|diagnostics' PROMPTKIT.md` → 0 hits), so Step 2a is skipped per the
workflow contract and no `error`/`warning`/`info` rows are available to map onto severities. The gate
table above is the substitute evidence and is labelled as such.

### 💡 [SUGGEST]

- **S1 — consolidate the two readiness probes.** `waitForReady` (`server-process.ts:547-567`) and
  `answersReadiness` (`:591-601`) issue the same `GET ${origin}/__readiness-probe__`, apply the same
  `status < 500` predicate, and both cancel the body. They differ only in abort strategy
  (`AbortController` wired to `child.once('exit')` + a 2 s per-attempt cap vs
  `AbortSignal.timeout(timeoutMs)`). A shared `probeOnce(origin, signal)` returning the status would
  leave each caller owning only its own abort policy. See
  `SIMPLIFICATION-REVIEW-2026-11-22-promptkit-v2-sync-branch-001`.
- **S2 — `resolveSpawnEnv` names three variables, the child requires four.**
  `lib/env/server.ts:55-62` makes `DATABASE_URL` mandatory, but `server-process.ts:348-356` settles only
  the three `NEXT_PUBLIC_*` names. A missing `DATABASE_URL` therefore surfaces as
  `Next test server exited before readiness (code 1)` rather than as a named error — the exact failure
  shape AC-6 was written to eliminate.
- **S3 — the owned path has no freshness guard.** `confirmSurvived` exists because a child can die just
  after answering readiness; `global-setup.ts:154` uses it, the owned path (`test-server.ts:189`) does
  not, so the first test's fetch is what reports it.
- **S4 — six API test files assert nothing on a non-ok envelope.** e.g.
  `tests/integration/api/measurements.test.ts:85` `if (envelope.ok) expect(MeasurementSchema.parse(envelope.data)).toMatchObject({ value: 82.5 });`
  — a `{ ok: false }` response passes the test. Same shape at `auth:11`, `export:73`,
  `import-legacy:69`, `prefill:75`, `profile:33`. **Pre-existing and untouched by `544081d`**, so this
  is not a regression — but "84 green" is 84 *executed*, not necessarily 84 *asserted*, which matters
  given this task's own subject.
- **S5 — `81fdd3c` (drizzle 0.45.4 / vitest 5.0.5) has no Task Record.** The six pre-existing failures
  are attributed to it in three places (`docs/specs/2026-11-19-spec-api-suite-hardening.md:52-54`) but no
  record owns the upgrade, its risk, or its rollback. Worth a retrospective record before the PR.
- **S6 — three of four reviews violate the anchor-placement rule.** `pk:review` requires the
  `REVIEW-<slug>` anchor *immediately before* the H1. Correct only in
  `docs/reviews/2026-09-21-m4-28-slice-b-batch-fan-out.md:1`; the anchor sits on line 3 after the H1 in
  `2026-11-19-api-suite-shared-server.md` and `2026-10-23-promptkit-v2-migration-plan-review.md`, and is
  absent entirely from `2026-10-21-promptkit-os-install-audit.md`. This report follows the rule.

### 👏 [PRAISE]

- **The `passWithNoTests: false` fix is the right shape.** `vitest.api.config.ts:40` closes the
  green-from-silence hole at the collection contract rather than in a helper, so it cannot be bypassed
  by a code path. The base lane keeps `passWithNoTests: true` (`vitest.config.ts:25`), which is
  correct — a broad lane is allowed to be empty; a targeted lane is not.
- **The teardown redesign is genuinely subtle and got it right.** `server-process.ts:286-296`: the 5 s
  timer escalates to SIGKILL instead of settling, the promise settles on the child's own `exit`, and an
  8 s `abandon` timer is the last resort. The docstring records the two bugs this replaced
  (`:272-282`) — a guard that never fired because `signalCode` is set while `exitCode` stays `null`,
  and a timer that resolved before the kill landed. Writing down the failure you fixed is rare and
  valuable.
- **The probe-timeout bug was found by measurement, not by reading.** A listener that accepts but never
  answers parked `waitForReady` inside an unanswered `fetch` for 59,476 ms; the `AbortController` +
  2 s cap brought the same case to a 4,534 ms exit 1. That is a real 13× improvement on a failure path
  nobody tests deliberately.
- **`writeServerManifest` is atomic** (`.tmp` + `renameSync`) and `fileSize` distinguishes missing
  (`0`) from unreadable (throws) — two small correctness choices that make the manifest trustworthy.
- **The unit suite tests the pure helpers, not the harness.** `tests/unit/infra/api-harness.test.ts`
  (36 tests, no database) covers `readPort`, `parseServerManifest`, `isServerLogEntry`,
  `assertSupportedPlatform`, and the atomic write — the parts where a bug is invisible at runtime.
- **The byte-offset log reader** in `test-server.ts` means each test file reads only its own new bytes,
  so no cross-file log leakage is possible. It is more code than `tail` and it is the correct trade.

---

## Simplification Audit

- **Review ID**: `REVIEW-2026-11-22-promptkit-v2-sync-branch`
- **Audit Status**: `complete`
- **Resolved Diff Reference**: `git diff 4d06e7a...f0b413e` (34 files, +6,618 / −1,774)
- **Audit Result**: **Candidate(s) recorded**
- **Authority**: `pk:review`; this report is the sole home for findings and recommendations

Dead-export sweep first, since the source review's S6 claimed dead surface: every export of
`server-process.ts` has at least one consumer outside its own module — `logTail` 9, `describeExit` 4,
`parseServerManifest` 14, `readServerManifest` 4, `removeServerManifest` 7, `truncateFile` 7,
`pruneStaleOwnedLogs` 5, `assertSupportedPlatform` 5, `signalApiServer` 4, `readPort` 9,
`API_TEST_PORT` 12, `apiOrigin` 11, `RESULTS_DIR` 2, `SHARED_LOG_PATH` 6, `stopChild` 5,
`confirmSurvived` 7, `answersReadiness` 7, `waitForReady` 9, `fileSize` 9, `isProcessAlive` 8.
**No deletion candidates remain at the export level** — the earlier S6 finding is genuinely resolved.
The two candidates below are at the statement level.

<a id="SIMPLIFICATION-REVIEW-2026-11-22-promptkit-v2-sync-branch-001"></a>
#### Simplification Candidate: `SIMPLIFICATION-REVIEW-2026-11-22-promptkit-v2-sync-branch-001`

- **Candidate ID**: `SIMPLIFICATION-REVIEW-2026-11-22-promptkit-v2-sync-branch-001`
- **Classification**: `consolidation`
- **Affected Location**: `tests/integration/api/server-process.ts:547-567` (`waitForReady` probe) and
  `tests/integration/api/server-process.ts:591-601` (`answersReadiness`)
- **Diff Evidence**: both bodies are new in this diff. They fetch the same URL
  (`${origin}/__readiness-probe__`), apply the same `status < 500` predicate, and both call
  `response.body?.cancel()`; they differ only in abort strategy — `AbortController` aborted by
  `child.once('exit')` with a per-attempt cap, versus `AbortSignal.timeout(timeoutMs)`.
- **Behavior-Preservation Condition**: every caller keeps its current semantics —
  `waitForReady(origin, child, logPath, 30_000)` still aborts an in-flight probe when the child exits and
  still reports the log tail on deadline; `answersReadiness(origin, 2_000)` still makes exactly one
  attempt and still returns `false` on any error. `grep -rn "answersReadiness\|waitForReady" tests/`
  shows only `global-setup.ts` and `test-server.ts` as consumers, so no public signature moves.
- **Risk**: low, and asymmetric — the abort wiring is what fixed the 59,476 ms park, so a careless merge
  reintroduces it. The per-attempt cap must stay on the `waitForReady` side.
- **Verification Action**: `npm run test:api` stays 14 files / 84 tests green; the occupied-`:3101`
  probe still exits 1 inside ~5 s; `tests/unit/infra/api-harness.test.ts` stays 36 passed;
  `npm run typecheck` stays exit 0.
- **Recommendation**: extract `probeOnce(origin, signal): Promise<boolean>` and let each caller own its
  abort policy. Roughly 20 lines collapse to 12 with one predicate in one place — the kind of change that
  makes a future probe fix land once instead of twice.

<a id="SIMPLIFICATION-REVIEW-2026-11-22-promptkit-v2-sync-branch-002"></a>
#### Simplification Candidate: `SIMPLIFICATION-REVIEW-2026-11-22-promptkit-v2-sync-branch-002`

- **Candidate ID**: `SIMPLIFICATION-REVIEW-2026-11-22-promptkit-v2-sync-branch-002`
- **Classification**: `deletion`
- **Affected Location**: `tests/integration/api/fixtures.ts:63-65` (`SUPABASE_ANON_KEY` `??` fallback)
  and `tests/integration/api/fixtures.ts:76-77` (the two `process.env … ??=` assignments)
- **Diff Evidence**: these lines are **not** in this diff — they are the pre-existing substitution that
  `resolveSpawnEnv` (`server-process.ts:338-357`, new) was written to replace. The new function's
  docstring asserts the harness *"no longer substitutes a local-development key"*; `fixtures.ts` still
  does, and all 13 API test files import it before `beforeAll` runs.
- **Behavior-Preservation Condition**: `resolveSpawnEnv` supplies all three `NEXT_PUBLIC_*` values to
  the spawned child, so the child does not need `process.env` mutated; the in-process test client reads
  `process.env.NEXT_PUBLIC_SUPABASE_URL`/`_ANON_KEY` at its own module scope and must therefore be
  switched to the local `SUPABASE_URL`/`SUPABASE_ANON_KEY` constants (or given the `resolveSpawnEnv`
  values) in the same change. Verified this turn: the key **is** present in the loaded environment
  (`--env-file-if-exists=.env.local`), so nothing currently depends on the fallback value itself.
- **Risk**: medium — a partial deletion leaves the in-process client undefined and every API test fails
  with a 401 rather than a clear message. Do it in one commit and run the full lane.
- **Verification Action**: `npm run test:api` stays 14 / 84 green; then, with
  `NEXT_PUBLIC_SUPABASE_ANON_KEY` unset in the environment, a **single-file** run
  (`npx vitest run --config vitest.api.config.ts tests/integration/api/measurements.test.ts`) must now
  fail with `resolveSpawnEnv`'s named message instead of silently working. That second command is the
  actual proof, and it currently fails the wrong way.
- **Recommendation**: delete the fallback and the two `??=` lines, keeping `fixtures.ts:79-82`'s
  collection-time loud fail. This is the same change as I1 seen from the simplification side: one
  contract, one owner, no shadow copy.

---

## Independent Fresh-Context Verification (Level 2)

One independent read-only reviewer (`fresh-verifier`) ran on a single pass, given **only** the AC-1…AC-15
text, the resolved diff range, the recorded test commands with their exit codes, and bounded claim
excerpts. It did not author this change, was not told the verdict, and did not delegate.

**Round accounting**: 1 round consumed of the 6-round default budget; no evidence was reused from an
earlier round, so nothing in the matrix below is labelled historical. Two verifier claims that did not
survive my own re-check are recorded under the matrix.

| AC | Verifier | My re-check |
| :--- | :--- | :--- |
| AC-1 count / one boot | Pass | Pass — 14/84, `Ready in` × 1 |
| AC-2 zero-file exits non-zero | Pass | Pass — `vitest.api.config.ts:40` |
| AC-3 manifest + port validation | Pass | Pass — 36 unit tests |
| AC-4 stop() returns after exit | **Partial** | Partial — 8 s `abandon` timer can settle first (`server-process.ts:295`) |
| AC-5 interrupt leaves no orphan | **Partial** | Partial — shared path only; owned path has no handler (F3) |
| AC-6 spawn error is named | Pass | Pass — ENOENT, <5 s |
| AC-7 occupied port fails fast | Pass | Pass — 4.5 s, EADDRINUSE |
| AC-8 fileSize missing vs unreadable | Pass | Pass |
| AC-9 entry without msg not captured | Pass | Pass |
| AC-10 win32 throws | Pass | Pass |
| AC-11 no workflow change | **Fail (branch) / Pass (`544081d`)** | Fail for the branch — 46/4 (F1) |
| AC-12 typecheck + lint exit 0 | Unverifiable (read-only) | Pass — measured this turn |
| AC-13 same 6 failures | Unverifiable (no test run) | Pass on substance, fail on counts (F5) |
| AC-14 docs agree | Pass (as recorded) | Fail — counts disagree (F5) |
| AC-15 validator exits 0 | Pass | Pass — `VALID\|RECORDS=6\|ROOT=.` |

**Verifier claims I corrected rather than merged:**

- *"AC-5 fails outright because no signal handler exists."* **Corrected**: it exists and is correct on
  the shared path (`global-setup.ts:59`, installed at `:133`, removed at `:137`, `:155`, `:181`). The
  gap is the owned path only.
- *"AC-12 is unverifiable."* **Corrected**: both gates were executed this turn (typecheck 0, lint 0), so
  it is verified by measurement, not by the verifier.

---

## Socratic Debrief & Next Steps

Three questions the author should be able to answer before this branch becomes a PR:

1. **Which code path did the fix actually fix?** `resolveSpawnEnv` is correct and unreachable on the
   owned path, because `fixtures.ts` still injects the key at import time. If the answer is "the lane
   that runs in CI", the spec should say so, because the developer-facing path is the one that misleads.
2. **What does "no workflow file changed" mean when the branch changed one?** AC-11's evidence is a
   working-tree status, which is empty at `HEAD` by construction. An AC whose evidence cannot fail is
   not a control — the same principle this branch's own §6 states as *"a control does not exist until a
   test proves it runs"*.
3. **Which `docs/STATE.md` wins?** `origin/main` archived 2,724 lines so the live file stays readable;
   this branch deleted 1,082 lines and points at git history. Both are defensible, they cannot both
   land, and the branch has never seen main's decision (`378a5cc` is not an ancestor).

Order of work, cheapest first:

1. **Fix the evidence, not the code** (F1, F5, I4, I6): restate AC-11 scoped to `544081d`, make the
   spec's AC-13 row cite the record, and refresh `docs/STATE.md` §3A + a §8 row from this turn's
   numbers. No test run needed.
2. **Close the anon-key loop** (I1/F2 + candidate 002 + I3): delete the `fixtures.ts` fallback, then add
   the anon-key/APP_URL check to `scripts/preflight.ts`. Verify with the unset-key single-file run.
3. **Fix the owned-path leak** (F3/I2): `stop()` in the catch and install the signal cleanup.
4. **Resolve `docs/STATE.md` against main** (I5) — adopt `STATE-ARCHIVE.md`, re-apply the branch edits,
   and the branch's only merge conflict disappears.
5. **Then** the polish: probe consolidation (S1), `DATABASE_URL` in the spawn env (S2), `confirmSurvived`
   on the owned path (S3), and `superseded` status on the three stale reviews (I7).

**This review authorizes nothing.** Commit, push, PR, and merge remain the owner's decision.

---

## Completion Criteria

- [x] Review mode pinned and `check-synthetic-base.sh` green (branch mode, `4d06e7a...f0b413e`).
- [x] Accidental Data Loss Audit performed over all 34 files; result recorded (clean in code, I5 in docs).
- [x] Step 2a recorded as `not measured` with the reason (`PROMPTKIT.md` sets no `LSP Enabled`).
- [x] Every AC-1…AC-15 mapped to Pass / Partial / Fail with the command or line that decides it.
- [x] Independent fresh-context verification executed, 1 round consumed, corrections recorded.
- [x] Simplification Audit completed with the dead-export sweep; 2 candidates recorded with the 8
      required fields each.
- [x] Every number in this report traces to a command executed or a file read this turn.
- [x] Anchor placed immediately before the H1.

---

## Related References

- [`REVIEW-2026-11-19-api-suite-shared-server`](2026-11-19-api-suite-shared-server.md#REVIEW-2026-11-19-api-suite-shared-server)
  — the source review whose findings this branch remediated. **Its findings are now fixed; its status
  should become `superseded` (I7).**
- [`PLAN-api-suite-hardening`](../specs/2026-11-19-spec-api-suite-hardening.md#PLAN-api-suite-hardening)
  — the spec reviewed on Axis 1.
- [`TASK-api-suite-hardening`](../tasks/2026-11-19-api-suite-hardening.md#TASK-api-suite-hardening)
  — the canonical record, closed `completed`.
- [`TASK-ci-runtime-reduction`](../tasks/2026-10-23-ci-runtime-reduction.md#TASK-ci-runtime-reduction)
  — owns the `test.yml` change that AC-11 contradicts; `awaiting_review`, ACs pending a post-merge run.
- [`PLAN-promptkit-v2-3-upgrade`](../specs/2026-11-19-spec-promptkit-v2-3-upgrade.md#PLAN-promptkit-v2-3-upgrade)
  — owns the `STALE(+36)` doctor row this report accepts as deliberate.
- [`ci-cost-measurement.md`](../releases/ci-triage/ci-cost-measurement.md) — the F4 correction that
  withdrew the "~156–169 s saved" figure.
- `git diff 4d06e7a...f0b413e` — the resolved diff.
