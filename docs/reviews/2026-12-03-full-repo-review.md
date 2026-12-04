<a id="REVIEW-2026-12-03-full-repo-review"></a>
# Review: Whole-Repository Audit — ppl-fitness-tracker

- **Review ID**: `REVIEW-2026-12-03-full-repo-review`
- **Review Status**: `complete`
- **Resolved Diff Reference**: whole tree at `2e33e16` — `git diff 4b825dc..2e33e16` (empty-tree diff: 459 tracked files, +92,369 lines). Working tree clean apart from five untracked paths listed in F-06 (this report is one of them).
- **Mode**: Whole-tree audit (the request was to review the repository, not a single branch). Branch-mode reference for comparison: `git diff 551508a..2e33e16` = 10 files, +613/−130.
- **Ceremony Level**: `Level 2 (Controlled Work)` — the surface under audit contains the auth fence, the RLS seam, the public API contracts, and the schema/migration folder. No source was edited.
- **Canonical Task Record**: none for this audit. Related governance work: [TASK-promptkit-v2-10-upgrade](../tasks/2026-12-03-promptkit-v2-10-upgrade.md#TASK-promptkit-v2-10-upgrade).
- **Authority**: this report records findings and recommendations only. It does not edit source and does not authorize commit, push, PR, merge, release, or rollback.

---

## Executive Summary

- **Overall Verdict**: **Approve with follow-ups** — the security spine of this repository is stronger than its documentation and stronger than most codebases of this size, but the boot guard added most recently is still bypassed at every place it names as its own motivation, and two governance numbers a reviewer would trust no longer match the tree.
- **Spec Fidelity**: **Minor Gaps** — the repo does what `PROMPTKIT.md` and the ADRs say it does, except for the test-count census (`PROMPTKIT.md:102`) and the `STATE.md` size ceiling the kit doctor already flags.
- **Technical Standards**: **Minor Code Smells** — zero `any`, zero `console.*`, zero `TODO/FIXME` in `src/` and `lib/`; zero unbounded destructive statement anywhere in the tree. The defects are four non-null assertions, one duplicated test fixture, five untracked governance paths, one deprecated Next 16 file convention, and one stale comment name.
- **Blocking findings**: **none**. The mandatory Accidental Data Loss audit is clean (§3.1).

**Gates executed this turn** (`HEAD` = `2e33e16`; `git status --porcelain` → 5 untracked paths, no modified files):

| Gate | Command | Exit | Result |
| :--- | :--- | :--- | :--- |
| Typecheck | `npm run typecheck` | 0 | `✓ Types generated successfully` |
| Lint | `npm run lint` | 0 | `eslint --max-warnings=0 .` clean |
| Unit + integration (non-API) | `npm test` | 0 | `Test Files 71 passed (71)` · `Tests 748 passed (748)` |
| API route-handler suites | `npm run test:api` | **not measured** | Supabase/Docker not running this session |
| E2E (Playwright) | `npm run test:e2e` | **not measured** | requires the production build plus Supabase |

The two unmeasured gates are the ones that actually exercise the seams this report praises. Treat every strength claim below about auth and RLS as *read-verified*, not *run-verified*.

---

## 1. Scope and Shape

| Area | Files | Lines | Note |
| :--- | ---: | ---: | :--- |
| `src/` | 54 | 7,728 | App Router pages, 11 route handlers, client state |
| `lib/` | 62 | 8,278 | repositories, domain, contracts, http, logger, auth |
| `tests/` | 116 | 26,048 | 55 unit, 30 integration (14 in `api/`), 16 e2e specs |
| `db/` + `supabase/` | 16 | 2,679 | schema, seeds, 10 migrations |
| `scripts/` | 15 | 3,130 | preflight, mutation probe, perf, contrast, SW manifest |
| `docs/` | 141 | — | 423-line `STATE.md`, 7 ADRs, task/spec/review history |
| `.promptkit/` | submodule | 36 MB | engine v2.10.0 at `e1c84d8` |

Largest source units, and the only ones where size is itself a finding:

| File | Lines |
| :--- | ---: |
| [src/app/session/[id]/runner.tsx](../../src/app/session/%5Bid%5D/runner.tsx) | 1,397 |
| [lib/repositories/workout-repository.ts](../../lib/repositories/workout-repository.ts) | 1,394 |
| [lib/domain/import/legacy-importer.ts](../../lib/domain/import/legacy-importer.ts) | 578 |
| [src/app/state/sync-engine.ts](../../src/app/state/sync-engine.ts) | 410 |
| [lib/domain/sync/sync-engine.ts](../../lib/domain/sync/sync-engine.ts) | 325 |

---

## 2. Axis 1 — Spec Fidelity

Checked the tree against `PROMPTKIT.md`, the seven ADRs, and the closed task records the governance files cite.

| # | Claim in the repository | Measured on this tree | Verdict |
| :--- | :--- | :--- | :--- |
| 1 | `PROMPTKIT.md:102`: 80 `.test.ts` files — 51 unit, 29 integration | **85** total — **55** unit, **30** integration | **Drifted (F-02)** |
| 2 | `PROMPTKIT.md:102`: `npm test` runs the non-API groups — 66 files | **71** files, 748 tests | **Drifted (F-02)** |
| 3 | `PROMPTKIT.md:102`: 14 route-handler suites in `api/` | 14 | Accurate |
| 4 | `PROMPTKIT.md:102`: 16 spec files for E2E | 16 `*.spec.ts` | Accurate |
| 5 | ADR-0003: app connects as non-owner `app_authenticated`, `NOBYPASSRLS` | `.env.example` plus [lib/db/client.ts:41-49](../../lib/db/client.ts#L41-L49) read `DATABASE_URL` only; `MIGRATION_DATABASE_URL` never consulted there | Accurate |
| 6 | `M4-31` AC-8: the wiring cannot silently vanish | [tests/unit/infra/env-validation.test.ts](../../tests/unit/infra/env-validation.test.ts) static guard exists; [src/instrumentation.ts:57-58](../../src/instrumentation.ts#L57-L58) logs then `process.exit(1)` | Accurate — but see **F-01** |
| 7 | `M4-31` Objective: fails at boot instead of at the first request | True for `next start`; **not** true for the Supabase read sites, which still use `!` | **Partial (F-01)** |
| 8 | ADR-0007: realtime declined, poll floor accepted | subsequent sync uses the `serverSeq` short-circuit; CI starts Supabase with `-x realtime` | Accurate |
| 9 | `STATE.md` as the board of record | 423 lines / 126,435 bytes; line 103 alone is 14,776 chars | **Over kit ceiling (F-03)** |

**Verdict: Minor Gaps.** Nothing behavioral is missing from the spec. What is missing is maintenance of the numbers the spec uses to describe itself — survivable only because the tree is easy to re-measure.

---

## 3. Axis 2 — Standards and Code Quality

### 3.1 Mandatory Accidental Data Loss Audit — CLEAN

Whole-tree scan for `DROP TABLE`, `DROP COLUMN`, `TRUNCATE`, `DELETE FROM`, `rm -rf` and `git reset --hard`. Exactly four destructive statements exist, all bounded:

| Location | Statement | Bound |
| :--- | :--- | :--- |
| [db/seed/stretches.ts:267](../../db/seed/stretches.ts#L267) | `DELETE FROM routine_exercises WHERE id = ANY($1::uuid[])` | explicit id array |
| [db/seed/exercises.ts:439](../../db/seed/exercises.ts#L439) | `DELETE FROM routine_exercises WHERE id = ANY($1::uuid[])` | explicit id array |
| [supabase/migrations/0007_auth_user_cascade.sql:45](../../supabase/migrations/0007_auth_user_cascade.sql#L45) | `DELETE FROM public.profiles p WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.id)` | `NOT EXISTS`; runs inside an `IF NOT EXISTS (pg_constraint ... profiles_id_auth_users_fkey)` guard with `RAISE NOTICE` and `ROW_COUNT`, then attaches `ON DELETE CASCADE`. Deleting stranded orphans is the migration purpose — deliberate, guarded repair. |
| [scripts/mutation-check.ts:97](../../scripts/mutation-check.ts#L97) | `DROP TABLE IF EXISTS public.unprotected_future_table` | drops only the table the same script created as a mutation probe |

No `rm -rf` in `scripts/` or `package.json`. No `git reset --hard` anywhere. **Zero [BLOCKING] data-loss findings.**

### 3.2 Hygiene census (measured)

| Metric | Count | Gate |
| :--- | ---: | :--- |
| `any` in `src/` and `lib/` | **0** real (1 grep hit is prose at [lib/auth/require-user.ts:56](../../lib/auth/require-user.ts#L56)) | clean |
| `TODO` / `FIXME` in `src/` and `lib/` | **0** real (1 hit is prose at [lib/auth/rate-limit.ts:17](../../lib/auth/rate-limit.ts#L17)) | clean |
| `console.*` calls in `src/` and `lib/` | **0** (5 hits are comments; [tests/unit/infra/console-ban.test.ts](../../tests/unit/infra/console-ban.test.ts) guards the ban) | clean |
| `process.env.X!` non-null assertions | **6** (4 on a production path) | **F-01** |
| Committed JWT literals | **16** occurrences / **2** distinct values across **10** test files | **F-04** |
| Inline style props / style tags in `src/**/*.tsx` | 0 / 0 | backs the CSP claim |
| a11y attributes in `src/` | 8 `aria-live`, 5 `aria-label`, 4 `aria-labelledby`, 3 `aria-hidden`, 3 `aria-atomic`, 1 `aria-pressed`, 1 `aria-current` | reasonable for the surface |

### 3.3 Findings

#### [IMPORTANT] F-01 — The env guard is still bypassed at all six sites it names as its motivation

[lib/env/server.ts:12-17](../../lib/env/server.ts#L12-L17) states the reason the file exists: the two Supabase variables were read with non-null assertions in `src/middleware.ts` and `lib/supabase/{server,cookie-jar}.ts`, and a `!` erases to no check at all.

All six of those assertions are still present:

| File | Lines | Path |
| :--- | ---: | :--- |
| [src/middleware.ts](../../src/middleware.ts#L41) | 41, 42 | **production, every request** |
| [lib/supabase/server.ts](../../lib/supabase/server.ts#L23) | 23, 24 | **production, every server render** |
| [lib/supabase/cookie-jar.ts](../../lib/supabase/cookie-jar.ts#L36) | 36, 37 | test-only (comment at :31-32) |

The boot assertion in [src/instrumentation.ts:39-63](../../src/instrumentation.ts#L39-L63) parses the same two variables, so on the normal `next start` path the values are proven non-empty before any request is served — the assertions are currently *provably* safe. The risk is structural, not present-day: the guard and the read sit in different files with no type-level link, so a future edit to the required set, or a deployment that runs app code without the instrumentation hook (tests, scripts, a different runtime), silently restores the exact failure mode the task record was written to close. `M4-31` section 2 lists `lib/supabase/*` as an explicit non-goal, which makes this a **bookkeeping** gap rather than a defect — the code and the record agree, and only the `lib/env/server.ts` header still reads as if the fix landed at the read sites.

**Recommendation**: read the two values once through `assertServerEnv` (or a small `supabaseClientEnv()` helper) in `lib/supabase/server.ts` and `src/middleware.ts`, or correct the header comment to say the boot guard is the enforcement and the read sites keep `!` by decision. Either satisfies the record; the current state is the only combination that misleads.

#### [IMPORTANT] F-02 — Governance test census no longer matches the tree

[PROMPTKIT.md:102](../../PROMPTKIT.md#L102) says 80 test files (51 unit / 29 integration) and that `npm test` runs 66. Measured this turn: 85 files (55 unit / 30 integration); `npm test` runs 71 and passes 748 tests. The line already carries the honest escape hatch that per-test totals are not re-measured on this tree, but the file counts read as measured facts and are not.

This matters more than a typo because `pk:review` and `pk:doctor` both quote this line as the repository self-description. **Recommendation**: update to 85 / 55 / 30 / 71 / 748 alongside any future test addition, or replace the numbers with the command that produces them.

#### [IMPORTANT] F-03 — docs/STATE.md is roughly 31K tokens against a 6K ceiling

[docs/STATE.md](../STATE.md): 423 lines, 126,435 bytes, with line 103 alone carrying 14,776 characters. `check-doctor` reports `state-freshness STALE (tokens ~31K > 6000)`. The file is loaded into context by every session that follows the governance protocol, so the cost is paid on every turn of every future task — the single largest recurring context tax in the repository.

**Recommendation**: run `pk:checkpoint` to compact. The completed-milestone table is the bulk; it belongs in `docs/tasks/` history, not in the live board.

#### [IMPORTANT] F-04 — Two local-dev JWT literals duplicated across ten test files, with no shared fixture module

16 occurrences, exactly 2 distinct values (the Supabase CLI well-known dev anon and service_role tokens), spread over `tests/integration/{tenancy,auth-user-cascade,auth-confirm,require-user,handle-new-user-trigger,rls-user-data-tables,rls-content-tables}.test.ts`, `tests/integration/repository/{workout-repository,legacy-import-repository}.test.ts`, and `tests/integration/api/fixtures.ts`. `tests/` has no `support/` module — `fixtures.ts` is scoped to `api/`.

These are not secrets (published demo tokens that only authenticate against `127.0.0.1`), so this is not a leak. It is a rotation hazard and a copy-paste hazard: the tokens are byte-identical by provenance luck, and nothing fails if one copy drifts.

**Recommendation**: one `tests/support/local-supabase.ts` exporting both literals plus `SUPABASE_URL`, imported by all ten files.

#### [IMPORTANT] F-05 — fixtures.ts still mutates process.env on the single-file path

[tests/integration/api/fixtures.ts:85-94](../../tests/integration/api/fixtures.ts#L85-L94):

```ts
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321';   // :85
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '<dev service_role JWT>'; // :86-87
process.env.NEXT_PUBLIC_SUPABASE_URL ??= SUPABASE_URL;                                      // :94
```

Line 94 writes the URL onto `process.env` at module scope. The header comment at [:80-83](../../tests/integration/api/fixtures.ts#L80-L83) explicitly clears `SUPABASE_SERVICE_ROLE_KEY` because it is never written onto `process.env` and so does not defeat `resolveSpawnEnv` — that reasoning is correct for the service-role key and does **not** cover line 94, which is precisely a write onto `process.env`. Under `globalSetup` the write is redundant; on a direct single-file `vitest run tests/integration/api/foo.test.ts` it is what makes the file pass at all.

**Recommendation**: keep the `??` default for the local constant and delete line 94 only if a measured direct single-file run still passes; otherwise keep it and extend the comment to state which path depends on it. The current combination — a fallback, a write, and a comment that explains away a different variable — is the state most likely to be misread later.

#### [IMPORTANT] F-06 — Five governance paths are untracked and not ignored

`git status --porcelain` this turn (five entries; this report is the fifth):

```
?? .agents/                                                   10 installed Brevo skills
?? .claude/                                                   symlinks into .agents/skills
?? docs/reviews/2026-11-22-promptkit-v2-sync-branch.md        580-line prior review
?? docs/reviews/2026-12-03-full-repo-review.md                this report
?? skills-lock.json                                            3,111 bytes
```

[.gitignore](../../.gitignore) (41 lines) covers `node_modules`, `.next`, `test-results`, `playwright-report`, `coverage`, `.env*`, `.vscode`, `.idea`, `*.log`, `/drizzle/` and `public/sw-manifest.json` — none of the five. The next bulk staging either commits a skills tree installed per machine, or a reviewer has to notice it. Both review reports are finished work that should be tracked.

**Recommendation**: decide each path once — commit the two review reports, and either commit `skills-lock.json` plus `.agents/` (a lockfile exists to be committed) or add both to `.gitignore`. Do not leave all five in limbo.

#### [SUGGEST] F-07 — middleware is deprecated in Next 16 and renamed proxy

next@16.4.1. `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/middleware.md:11` states: the `middleware.js` file convention has been deprecated in Next.js 16 and renamed to `proxy.js`. The proxy doc adds (`proxy.md:255`): Proxy defaults to using the Node.js runtime, and the `runtime` config option is not available in Proxy files.

[src/middleware.ts](../../src/middleware.ts) is 93 lines carrying both the per-request CSP nonce and the Supabase session refresh — the most load-bearing 93 lines in the app. It sets no `runtime` option, so the Node default already matches, and the file needs only a rename (`middleware.ts` to `proxy.ts`, exported function `middleware` to `proxy`) plus a comment refresh. No repository doc mentions `proxy` at all, so the migration is not yet on any list.

**Recommendation**: rename in a dedicated commit verified by the CSP and session e2e suites, and note the convention in `PROMPTKIT.md`. Do not fold it into feature work — the file is the auth and CSP seam.

#### [SUGGEST] F-08 — Stale requireUser() naming in comments

[lib/auth/require-user.ts:94-99](../../lib/auth/require-user.ts#L94-L99) exports `requireUser` as a thin `{ userId }` wrapper. Every production caller (11 route and page files) imports `requireUserContext`; `requireUser` is reached only from `tests/integration/{auth-confirm,require-user}.test.ts`. Three comments still describe production behaviour as `requireUser()`:

- [src/middleware.ts:24](../../src/middleware.ts#L24) — says `requireUser()` also uses `getUser()`
- [src/middleware.ts:68](../../src/middleware.ts#L68) — calls per-route auth enforcement `requireUser()`'s job
- [lib/supabase/cookie-jar.ts:31](../../lib/supabase/cookie-jar.ts#L31) — names `requireUser()` and route handlers

**Recommendation**: rename `requireUser` to `requireUserId` (its actual return shape) and correct the three comments to name `requireUserContext`, which is what enforces auth.

#### [SUGGEST] F-09 — Two 1,400-line files carry most of the change risk

[src/app/session/[id]/runner.tsx](../../src/app/session/%5Bid%5D/runner.tsx) is 1,397 lines with roughly 1,200 of them inside a single Runner body and six useEffects; [lib/repositories/workout-repository.ts](../../lib/repositories/workout-repository.ts) is 1,394. Both are cohesive (the runner owns the session lifecycle, the repository owns the transaction surface), so this is not a split-for-splitting suggestion — but they are the two files where a reviewer cannot hold the blast radius in one pass.

**Recommendation**: only if a future change touches either file, extract along seams already present (Runner into timer/cue/persist hooks; repository into per-aggregate modules). Risk-logged, not queued work.

#### [SUGGEST] F-10 — The set_config guard is a bash text search in a TypeScript toolchain

[scripts/check-set-config.sh](../../scripts/check-set-config.sh) enforces the two-GUC ordering invariant with a recursive grep piped through four exclusion greps. It works and it is CI-wired ([.github/workflows/test.yml:146-152](../../.github/workflows/test.yml#L146-L152)), which is why this is a SUGGEST and not a fix request. The failure mode of a text-based guard is a false negative on a reformatted call (a space before the parenthesis, a template literal, a wrapper), and the repository already has better tools.

**Recommendation**: no action unless the guard is ever observed passing a violation.

#### [PRAISE] P-01 — The auth fence is genuinely one fence

[lib/auth/require-user.ts](../../lib/auth/require-user.ts) uses `supabase.auth.getUser()` (network-verified) and never `getSession()`, and it splits the failure by cause: `status === 0 || 429 || >= 500` becomes `serviceUnavailableError()` logged as a shed hop, while any genuine 4xx becomes `unauthenticatedError()`. That single branch is the difference between your session expired and we are down — the most commonly botched distinction in an auth helper.

#### [PRAISE] P-02 — withUser closes the GUC override hazard, and CI enforces it

[lib/db/with-user.ts](../../lib/db/with-user.ts) sets `request.jwt.claim.sub` to an empty string *before* `request.jwt.claims`, both with `is_local = true`, so a stale subject can never outlive a transaction. `scripts/check-set-config.sh` makes that ordering the only permitted `set_config` site. Every `withUser` repository calls `assertUserContext(userId, claims)` first; `ContentRepository` is the one documented exception and explains itself at [lib/repositories/content-repository.ts:9-27](../../lib/repositories/content-repository.ts#L9-L27) — public CDN-cacheable read, `owner_user_id IS NULL` in SQL, RLS as the backstop.

#### [PRAISE] P-03 — One unintended-500 producer

[lib/http/route-error.ts](../../lib/http/route-error.ts) maps every typed error to a specific envelope and funnels the remainder through exactly one log call, one `reportServerError` and one `internalError()`. Every route is wrapped by `loggedRoute`, and [tests/unit/api/route-scope.test.ts](../../tests/unit/api/route-scope.test.ts) fails a new handler that skips it. This is the pattern most repos get half-right.

#### [PRAISE] P-04 — The redactor is written for magic links specifically

[lib/logger/redact.ts](../../lib/logger/redact.ts) denies keys by normalized name (case- and punctuation-insensitive), scrubs JWT, email and bearer shapes, and reduces URLs to scheme plus host plus path — dropping query and fragment **because a magic-link code in the query string is the credential**. Denied keys are renamed with a Redacted suffix rather than silently dropped, so the log shape stays diagnosable.

#### [PRAISE] P-05 — The sync engine ordering is documented as a decision

[lib/domain/sync/sync-engine.ts](../../lib/domain/sync/sync-engine.ts) compares entity versions by effective timestamp, then deviceId, then clientSeq, then mutationId. The comment records *why* per-device outbox counters are not used: they would hand a systematic win to the device with the larger counter. Clock skew is clamped to plus or minus five minutes rather than trusted or rejected. Mutation-id reuse is detected by payload-hash mismatch, and a mutation aimed at another user session returns the generic rejection rather than revealing that the id exists.

#### [PRAISE] P-06 — CSP with no escape hatch, paid for honestly

[lib/http/csp.ts](../../lib/http/csp.ts) states there is no unsafe-inline in any mode, ever; unsafe-eval is dev-only; connect-src is self because Sentry moved to a same-origin tunnel route ([next.config.ts](../../next.config.ts)). The nonce is minted per request in [src/middleware.ts:33-36](../../src/middleware.ts#L33-L36) *before* any response object exists, and the comment at :29-32 explains the ordering hazard the cookie hook creates. Zero inline styles in `src/**/*.tsx` means the claim holds on the app surface.

#### [PRAISE] P-07 — The health endpoint refuses to do the popular wrong thing

[src/app/api/health/route.ts](../../src/app/api/health/route.ts) has no auth (a probe that requires a session cannot report a broken auth path), returns no-store on both 200 and 503, and deliberately does **not** call `reportServerError` on the 503 path — an outage is an expected condition and would flood the channel. Most health checks get all three of those backwards.

#### [PRAISE] P-08 — Contracts are strict on both ends

Every response schema is `.strict()` and producers validate before sending via `validateOutgoing`, so a producer that starts sending an extra field fails with a redacted 500 instead of quietly widening the public contract. Issue #105 removing the unused state field from the sync response schema is what that strictness is for.

### 3.4 Diagnostics Evidence (Step 2a — optional, read-only)

- **Evidence Source**: `tsc-cli` (`npm run typecheck`) and `eslint-cli` (`npm run lint`); no language-server session was used.
- **Coverage**: whole tree at `2e33e16`. The fixed-point diff for this audit is the empty-tree diff, so every diagnostic row falls inside it by construction.
- **Result**: zero `error` and zero `warning` diagnostics. Both commands exit 0 in the gates table above, so there are no rows to map to severity.
- **Not applicable**: `not measured` covers only `test:api` and `test:e2e`; those produce test results, not diagnostics.

---

## 4. Simplification Audit

<a id="SIMPLIFICATION-REVIEW-2026-12-03-full-repo-review-001"></a>
#### Simplification Candidate: SIMPLIFICATION-REVIEW-2026-12-03-full-repo-review-001

- **Candidate ID [Required]**: `SIMPLIFICATION-REVIEW-2026-12-03-full-repo-review-001`
- **Classification [Required]**: `deletion`
- **Affected Location [Required]**: [tests/integration/api/fixtures.ts:94](../../tests/integration/api/fixtures.ts#L94) — the module-scope `process.env.NEXT_PUBLIC_SUPABASE_URL ??= SUPABASE_URL` write
- **Diff Evidence [Required]**: whole-tree state at `2e33e16`; the line is redundant under `globalSetup`, which injects the environment before workers spawn.
- **Behavior-Preservation Condition [Required]**: a direct single-file run (`npx vitest run tests/integration/api/<file>.test.ts`) must still resolve the local Supabase URL.
- **Risk [Required]**: if `globalSetup` does not run for the direct path, deleting the line turns a passing file into a collection-time throw. That ambiguity is F-05.
- **Verification Action [Required]**: run one API suite both through `npm run test:api` and as a bare single-file `vitest run`; delete only if both pass.
- **Recommendation [Required]**: delete the line and replace it with a comment naming which path supplies the environment, or keep the line and extend the comment to admit it writes onto `process.env`. Either resolves the audit; the current comment explains a different variable.

---

## 5. Verdict and Recommended Order

**Axis 1 — Spec Fidelity: Minor Gaps.** No behavioral requirement is missing. `PROMPTKIT.md:102` and the size of `STATE.md` are maintenance debt against documents other gates read as fact.

**Axis 2 — Standards and Code Quality: Minor Code Smells.** No security defect, no destructive operation, no weakened assertion. The four production non-null assertions are *currently proven safe* by the boot guard; the finding is that the guard and the reads are coupled by nothing but intent.

Suggested order, cheapest first:

1. **F-06** — decide the five untracked paths (minutes; stops the next bulk staging from being ambiguous).
2. **F-02, F-03** — correct the test census; run `pk:checkpoint` on `STATE.md` (recovers roughly 25K tokens of recurring context).
3. **F-08** — rename the wrapper and fix three comments.
4. **F-05** — resolve the fixtures ambiguity with the measurement in section 4.
5. **F-04** — extract `tests/support/local-supabase.ts`.
6. **F-01** — route the two Supabase reads through the env helper, or amend the header comment. Bookkeeping either way.
7. **F-07** — `middleware.ts` to `proxy.ts` as its own commit, verified by the CSP and session e2e suites.
8. **F-09, F-10** — risk-logged only.

Nothing in this report authorizes a commit, merge, release, or deployment.
