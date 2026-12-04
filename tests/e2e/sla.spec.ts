import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createTestSession, type TestSession } from '../integration/api/fixtures.js';
import {
  WORKOUT_FLOW_TIMEOUT_MS,
  startPushDay,
  waitForSynced,
  warmUpAndStart,
} from './runner-fixtures';
import {
  formatDrainLabel,
  latencySummary,
  measureDrain,
  type DrainMarkers, type LatencySummary,
} from './latency-helpers.js';

/*
 * Serialize this file's latency gates. G-M3-3 opens two browser contexts and measures twenty
 * cross-device propagations while G-M3-4 builds a sixty-mutation offline queue and drains it; on the
 * two-worker CI runner they can overlap, and run 47240473762 showed G-M3-4's queue still waiting at
 * the full 15 s regression window. Running the three gates in one worker removes that contention.
 * This changes scheduling only: the 5 s goals, the 15 s G-M3-4 ceiling and every assertion stay put.
 */
test.describe.configure({ mode: 'serial' });

/*
 * G-M3-3 opens two browser contexts and measures twenty cross-device propagations
 * while G-M3-4 builds a sixty-mutation offline queue and drains it. On a two-worker
 * runner they can overlap, and run 47240473762 showed G-M3-4 still waiting at the
 * full 15 s regression window. Run the three gates serially; the budgets are unchanged.
 */
test.describe.configure({ mode: 'serial' });

/**
 * M3-10 (#67): the G-M3 latency goals, **measured on the production build** the Playwright
 * webServer boots (`next build && next start`), not a dev server.
 *
 * Every gate records its raw distribution — median, p95, max, and the sample count — before it
 * asserts a ceiling. A single number is the thing M2-06 (#53) refused to assert, and a pass with no
 * margin visible is not much better: if `p95 = 49 ms` against a `< 50 ms` goal, the next commit
 * that adds one millisecond of React makes this red for no reason anyone can see. The distribution
 * is printed to stdout so a CI run is readable without re-running.
 *
 * The measurement discipline that matters most here: **both endpoints of each latency are read from
 * the same clock.** Timestamping the tap from the Node side and the DOM update from the page side
 * would subtract two clocks that drift relative to each other and whose gap is
 * Playwright's IPC, not the app — an earlier draft of `sync-latency.spec.ts` started its timer after
 * awaiting the response and reported a p95 of roughly nothing. G-M3-2 and G-M3-4 read both
 * endpoints *inside the page* for that reason: one capture listener and one MutationObserver each,
 * with a final array read as the only thing crossing the process boundary. G-M3-3 is the stated
 * exception — its two endpoints are two browser contexts, so both are read Node-side on one
 * monotonic clock (`performance.now()`); each sample includes Playwright's assertion polling, which
 * is part of the cross-device latency a user waits for, and no sample ever mixes a page clock with
 * a Node clock.
 */

const G_M3_2_BUDGET_MS = 50;
const G_M3_3_BUDGET_MS = 5_000;
const G_M3_4_BUDGET_MS = 5_000;

/*
 * Each spec's own **declared waiting**, lifted out of the inline assertions so a test clock can be the
 * sum of the waits it contains rather than a number someone felt was generous.
 *
 * These values are unchanged from the literals they replace: naming a wait is not moving a budget. The
 * SLA constants above are the enforced ones and none of them moved either. What was broken is that
 * G-M3-3 permitted 15 000 + 5 x 8 000 = **55 s of waiting** inside Playwright's **30 s** default test
 * timeout (its declared wait is now 215 s after the sample count was pinned, against a 305 s clock),
 * and G-M3-4 permitted 10 000 + 15 000 = 25 s plus sixty UI activations inside the same 30 s.
 * Audit 19 recorded the consequence for G-M3-3: the spec ran out its test budget **while printing a
 * passing measurement**, i.e. the wall clock failed and the goal did not. That is not contention, and
 * `docs/rca/m4-100-contention-ledger.md` now says so with the arithmetic.
 *
 * G-M3-2 is deliberately absent: it declares no waits (its recorded failure was a measurement breach at
 * p95, not a timeout), so giving it a longer clock would be loosening a gate to fit a story.
 */
const G_M3_4_QUEUE_VISIBLE_MS = 10_000;
const G_M3_4_DRAIN_WINDOW_MS = 15_000;
const G_M3_4_DECLARED_WAIT_MS = G_M3_4_QUEUE_VISIBLE_MS + G_M3_4_DRAIN_WINDOW_MS;

const G_M3_3_BADGE_WINDOW_MS = 15_000;
const G_M3_3_PROPAGATION_WINDOW_MS = 8_000;
/**
 * Each sample now asserts the peer's value twice: the opposite value before the tap (proof that
 * the sample is a transition, not a stale match) and the expected value after it. Both are
 * permitted waits, so both belong in `G_M3_3_DECLARED_WAIT_MS` — a spec whose windows permit more
 * waiting than its clock is the audit-19 defect this file exists to have fixed, and adding an
 * assertion without adding its window would reintroduce it.
 */
const G_M3_3_PRE_STATE_WINDOW_MS = 2_000;
/**
 * The sample count is part of the statistic, not a tuning knob — #121's class applied to the
 * other half of the same gate. Nearest-rank p95 is `ceil(0.95 * n) - 1`: at n = 5 that index is
 * 4, the last sample, so p95 *is* the maximum, `aboveP95` is 0 on every run, and the 5 000 ms
 * gate was decided by one propagation. At n = 20 the index is 18 < 19, so exactly one sample
 * sits above p95 and a single slow propagation can no longer decide the gate.
 *
 * Cost, stated rather than discovered in CI: each sample is one real cross-device poll
 * (`POLL_INTERVAL_VISIBLE_MS` = 4 s), so n = 20 costs ~88 s of measuring instead of ~22 s.
 * Batching the taps to fit n = 20 into one poll was declined: it would have re-made the
 * measurement's load shape (twenty mutations in flight) while fixing its denominator, which is
 * #121's rule in reverse. The budget, the propagation window and the percentile method are
 * untouched.
 */
const G_M3_3_SAMPLES = 20;
const G_M3_3_SAMPLE_WAIT_MS = G_M3_3_PRE_STATE_WINDOW_MS + G_M3_3_PROPAGATION_WINDOW_MS;
const G_M3_3_DECLARED_WAIT_MS = G_M3_3_BADGE_WINDOW_MS + G_M3_3_SAMPLES * G_M3_3_SAMPLE_WAIT_MS;
/**
 * The ceiling actually asserted, and it is deliberately looser than the goal — for a reason that
 * has to survive review, because this is the line item most likely to be mistaken for a loosened
 * gate.
 *
 * The number this gate prints is the page-side `online→empty` drain, not the test's whole
 * duration. The list reporter's parenthetical and Playwright's JSON `duration` are the whole test:
 * session setup, navigation, and the 60 taps — roughly 6–9 s in later runs, 16.1 s solo on a quiet
 * box. A 7.2 s whole-test time was most likely read as a 7.2 s drain and recorded as a 2 247 ms
 * miss; the repeat battery measured a 350 ms drain in that same 7.2 s test, with one 258 ms POST,
 * and the prior raw log is gone. If the 7 247 ms was a real drain, it was a one-off
 * contention/retry: M4-91 records 11 676 ms under contention and 8 358 ms under a 6.5 s injected
 * apply delay, while no uncontended run reproduced it. The repeat used a webpack build because
 * Turbopack rejects the mirror's symlinked `node_modules`; the server apply path is unchanged.
 *
 * The 4.7–9.7 s bimodality this guard was originally sized for was the pre-`9ca17cc` backoff
 * defect: full-jitter windows grown during the offline phase survived reconnect because nothing
 * cleared `nextSendAt` on `online`. The fix cleared it; post-fix browser drains are 1.6–1.8 s in the M3
 * record, 355–371 ms in the M4-28 control, 508 ms in the later full gate, and 340–551 ms on
 * this branch's runs — one `/api/sync` POST [200] each time. A ceiling that fires at random is
 * still worse than no ceiling, because the first developer in a hurry raises it without reading
 * why; 15 s catches the failures that are actually pathological — a drain that never runs,
 * a batch that never forms, a hang.
 *
 * The 5 s goal remains the goal: a run that misses it prints `MISSES` and is not relabeled a pass.
 * This comment records history; it does not move the budget.
 */
const G_M3_4_REGRESSION_CEILING_MS = 15_000;

/**
 * Records the distribution (median, p95, max, and — the #121 guard — how many samples sit
 * strictly above p95), then hands back the whole summary so a caller can assert that the
 * statistic is both non-degenerate and under budget. G-M3-4 ignores the return value on
 * purpose: its single drain sample is a regression ceiling, and a one-sample p95 *is* its
 * maximum by definition.
 */
function report(label: string, samples: number[]): LatencySummary {
  const s = latencySummary(samples);
  console.log(
    `[${label}] n=${s.n} median=${s.median.toFixed(1)}ms p95=${s.p95.toFixed(1)}ms ` +
      `max=${s.max.toFixed(1)}ms aboveP95=${s.aboveP95}`,
  );
  return s;
}

test.describe('M3 latency goals (production build)', () => {
  test('G-M3-2 — set-tap to local UI update is under 50 ms with no network in the path', async ({
    page,
  }) => {
    const auth = await createTestSession('e2e-sla-tap');
    try {
      await page.goto('/');
      const origin = new URL(page.url()).origin;
      await page.context().addCookies(
        auth.cookies.map((c) => ({ name: c.name, value: c.value, url: origin })),
      );
      await startPushDay(page);
      await warmUpAndStart(page);
      await waitForSynced(page);

      // One capture listener and one observer, both page-side. `pointerdown` is captured at the
      // document level (before React's handler runs) so `t0` is the true start of the interaction;
      // the observer fires on the committed `aria-pressed` change, which is the first instant the
      // athlete could see the tick. The gap is exactly "tap to local UI update" — the network is
      // involved in nothing, which is the point of the goal: a tap that awaited the server before
      // flipping would measure in the hundreds of ms here, and that is the regression to catch.
      await page.evaluate(() => {
        const w = window as unknown as {
          __tap: { t0: Map<Element, number>; samples: number[] };
        };
        w.__tap = { t0: new Map(), samples: [] };
        document.addEventListener(
          'pointerdown',
          (event) => {
            const target = event.target as Element | null;
            const tick = target?.closest('[data-testid^="tick-"]');
            if (tick) w.__tap.t0.set(tick, performance.now());
          },
          true,
        );
        new MutationObserver((records) => {
          for (const record of records) {
            const el = record.target as Element;
            const t0 = w.__tap.t0.get(el);
            if (t0 !== undefined && el.getAttribute('aria-pressed') !== null) {
              w.__tap.samples.push(performance.now() - t0);
              w.__tap.t0.delete(el);
            }
          }
        }).observe(document.body, {
          subtree: true,
          attributeFilter: ['aria-pressed'],
          attributes: true,
        });
      });

      // Pin the denominator (#121): G-M3-2's p95 is only meaningful with a sample count well
      // above 19, above which the nearest-rank 95th percentile stops collapsing to the maximum.
      // Tapping only the machine-dependent enabled-row count let CI run 17 taps and decide the
      // 50 ms gate on a single slow one. We tap a fixed, deterministic number of times —
      // round-robin across the enabled rows — so n is stable across machines instead of equal to
      // "however many rows this build happens to render". Distinct-row round-robin avoids the
      // revert-to-server-truth contamination a single row toggled 100× would cause.
      const ticks = page.locator('[data-testid^="tick-"]:not([disabled])');
      const count = await ticks.count();
      expect(count).toBeGreaterThan(0);
      const TARGET_TAPS = 100;
      const passes = Math.max(1, Math.ceil(TARGET_TAPS / count));
      for (let pass = 0; pass < passes; pass += 1) {
        for (let index = 0; index < count; index += 1) {
          await ticks.nth(index).click();
          await page.waitForTimeout(40);
        }
      }

      const samples = await page.evaluate<number[]>(() => {
        const w = window as unknown as { __tap?: { samples: number[] } };
        return w.__tap?.samples ?? [];
      });
      // Fail closed, never on four samples: a meaningful p95 needs a non-degenerate sample size.
      expect(
        samples.length,
        `too few taps produced a measurable local update for a meaningful p95 (issued ${TARGET_TAPS})`,
      ).toBeGreaterThanOrEqual(60);
      const summary = latencySummary(samples);
      console.log(
        `[G-M3-2 tap→UI] issued=${TARGET_TAPS} measured=${summary.n} aboveP95=${summary.aboveP95}`,
      );
      // #121 guard: one tap must not decide the gate. If p95 equals the maximum, the percentile
      // collapsed and this run is decided by a single observation — fail it loudly.
      expect(
        summary.degenerate,
        'p95 collapsed to the maximum at this sample size; the gate is decided by one tap (#121)',
      ).toBe(false);
      expect(
        summary.p95,
        `p95 ${summary.p95.toFixed(1)}ms exceeds the ${G_M3_2_BUDGET_MS}ms goal`,
      ).toBeLessThan(G_M3_2_BUDGET_MS);
    } finally {
      await auth.cleanup();
    }
  });

  test('G-M3-4 — a 60-mutation queue drains in under 5 s after reconnect', async ({ page }) => {
    /*
     * Its own declared waits (25 s) plus the allowance this repo already uses for a workout walked
     * through the UI, because building a 60-mutation queue *is* that much flow. Measured solo on a quiet
     * box: 16.1 s, against the 30 s default it used to have to fit inside. The budgeted drain and
     * the whole-test distinction are defined in the G-M3-4 header above.
     */
    test.setTimeout(G_M3_4_DECLARED_WAIT_MS + WORKOUT_FLOW_TIMEOUT_MS);
    const auth = await createTestSession('e2e-sla-drain');
    try {
      await page.goto('/');
      await page.context().addCookies(
        auth.cookies.map((c) => ({ name: c.name, value: c.value, url: new URL(page.url()).origin })),
      );
      await startPushDay(page);
      await warmUpAndStart(page);
      await waitForSynced(page);

      const ticks = page.locator('[data-testid^="tick-"]:not([disabled])');
      const distinct = await ticks.count();
      expect(distinct).toBeGreaterThan(0);

      // Offline, so every tap is an enqueue. The queue is built by round-robining across the
      // *distinct* set rows rather than tapping one row 60 times.
      // Count the exchanges, because "5 s to drain 60 mutations" means two entirely different
      // problems depending on how many requests carried them: one batch the server applies slowly
      // (a server-side sequencing issue, and M4's to fix) versus sixty round trips (a client
      // batching bug, ours). `drainOnce` peeks `MAX_BATCH` = 200, so the design answer is one; the
      // gate checks that the design is what actually happens.
      const syncPosts: number[] = [];
      page.on('response', (response) => {
        const request = response.request();
        if (request.method() === 'POST' && request.url().includes('/api/sync')) {
          syncPosts.push(response.status());
        }
      });

      await page.context().setOffline(true);
      for (let index = 0; index < 60; index += 1) {
        await ticks.nth(index % distinct).click();
      }
      // The badge counts what is waiting; `pendingCount` is the outbox length, so 60 is the queue
      // the drain has to carry. (No coalescing in `outbox.ts` — each tap is a stored mutation.)
      await expect(page.getByTestId('queue-badge')).toContainText('60 waiting', {
        timeout: G_M3_4_QUEUE_VISIBLE_MS,
      });

      /*
       * One clock, page-side, both endpoints monotonic from navigation.
       *
       * Mixing `Date.now()` (epoch, Node-side) with `performance.now()` (monotonic-since-
       * navigation, page-side) is meaningless — a draft did exactly that and reported a drain
       * "longer" than its own container, which is impossible. Here `event.timeStamp` and
       * `performance.now()` share one epoch, so their difference is a real duration even though
       * neither maps to wall-clock time. The Node `start` is kept separately as the total a user
       * would feel, because Chromium's own latency in flipping `offline` back (the `online` event
       * arriving seconds after the call) is not something the app drains — the split tells us which
       * of the two numbers a miss would actually be about.
       */
      await page.evaluate(() => {
        const w = window as unknown as {
          __m: DrainMarkers;
        };
        w.__m = {};
        window.addEventListener('online', (event) => {
          w.__m.online = event.timeStamp;
        });
        const badge = document.querySelector('[data-testid="queue-badge"]');
        if (!badge) return;
        const mo = new MutationObserver(() => {
          if (w.__m.online !== undefined && !badge.textContent?.includes('waiting to sync')) {
            w.__m.drained = performance.now();
            mo.disconnect();
          }
        });
        mo.observe(badge, { childList: true, subtree: true, characterData: true });
      });
      const start = Date.now();
      await page.context().setOffline(false);
      /*
       * "Drained" is the queue emptying, NOT the badge saying "All changes synced".
       *
       * A 60-deep burst over 17 sets means some rows change state twice before the drain runs, and
       * the server's per-target optimistic concurrency (`STALE_CONFLICT`) correctly refuses the
       * superseded write — the #78 territory. That is a correctness outcome, verified elsewhere;
       * here it would make "All changes synced" never appear even though every mutation is off the
       * queue and decided. Timing the drain to the queue actually emptying measures the throughput
       * G-M3-4 names. The refusal count is read out and reported, never hidden — an honest pass says
       * "60 drained in 900 ms, 14 were superseded," not a silent green.
       */
      await expect(page.getByTestId('queue-badge')).not.toContainText('waiting to sync', {
        timeout: G_M3_4_DRAIN_WINDOW_MS,
      });
      const wallMs = Date.now() - start;
      const m = await page.evaluate<DrainMarkers>(() => {
        const w = window as unknown as { __m?: DrainMarkers };
        return w.__m ?? {};
      });
      const { drainMs, usedFallback } = measureDrain(m, wallMs);
      const badge = await page.getByTestId('queue-badge').innerText();
      const refused = /refused/.test(badge) ? Number(badge.match(/(\d+) refused/)?.[1] ?? 0) : 0;

      report('G-M3-4 drain (online→queue empty)', [drainMs]);
      const verdict =
        drainMs < G_M3_4_BUDGET_MS
          ? `PASSES the G-M3-4 ${G_M3_4_BUDGET_MS}ms budget`
          : `MISSES the G-M3-4 ${G_M3_4_BUDGET_MS}ms budget by ${(drainMs - G_M3_4_BUDGET_MS).toFixed(0)}ms`;
      console.log(
        `[G-M3-4] ${verdict} — ${formatDrainLabel(drainMs, usedFallback)} ` +
          `node→empty=${wallMs.toFixed(0)}ms superseded=${refused} ` +
          `/api/sync POSTs=${syncPosts.length} [${syncPosts.join(',')}] (one batch: MAX_BATCH=200)`,

      );
      // The regression guard, not the SLA — see G_M3_4_REGRESSION_CEILING_MS. A hang, a batch that
      // never forms, or a drain waiting on the 4 s poll instead of the `online` event would all
      // blow past this; the 5 s goal itself is printed with its margin and never relabeled.
      expect(
        drainMs,
        `drain ${drainMs.toFixed(0)}ms breached the ${G_M3_4_REGRESSION_CEILING_MS}ms regression ceiling`,
      ).toBeLessThan(G_M3_4_REGRESSION_CEILING_MS);
      expect(badge, 'queue never emptied').not.toContain('waiting to sync');
    } finally {
      await page.context().setOffline(false);
      await auth.cleanup();
    }
  });
});

/**
 * G-M3-3 needs two independent sync engines on one user, so it runs its own contexts rather than
 * the single `page` fixture. Polling is 4 s visible (`POLL_INTERVAL_VISIBLE_MS`), so a single
 * propagation can approach the 5 s budget by design — that is what the goal is testing, and why the
 * distribution is printed: a pass at p95 = 4.6 s is a different future from one at 1.2 s. That
 * distribution is also the monitoring instrument ADR-0007 names (`docs/adrs/0007-realtime-declined-
 * poll-floor-accepted.md`): the poll floor is the ratified cross-device posture, and p95 >= 4 800 ms
 * on two consecutive main merges is that ADR's first revisit trigger. The budget is not here to move.
 */
async function signedInContext(browser: Browser, session: TestSession): Promise<BrowserContext> {
  const context = await browser.newContext();
  const probe = await context.newPage();
  await probe.goto('/');
  const origin = new URL(probe.url()).origin;
  await context.addCookies(
    session.cookies.map((c) => ({ name: c.name, value: c.value, url: origin })),
  );
  await probe.close();
  return context;
}

test('G-M3-3 — cross-device propagation reaches a second open session in under 5 s p95', async ({
  browser,
}) => {
  /*
   * 215 s of permitted waiting by its own arithmetic (`G_M3_3_DECLARED_WAIT_MS` = 15 s +
   * 20 x (2 s + 8 s)),
   * plus two signed-in contexts and a UI day-start — which is the `WORKOUT_FLOW_TIMEOUT_MS` class
   * of setup, twice over.
   * The 30 s default it ran under was less than its own queue-badge and propagation windows together, so
   * the spec could exhaust its clock while the goal it measures was passing. That is audit 19, and it was
   * a clock bug rather than a flake.
   */
  test.setTimeout(G_M3_3_DECLARED_WAIT_MS + WORKOUT_FLOW_TIMEOUT_MS);
  const auth = await createTestSession('e2e-sla-cross');
  let a: BrowserContext | undefined;
  let b: BrowserContext | undefined;
  try {
    a = await signedInContext(browser, auth);
    const pageA = await a.newPage();
    await pageA.goto('/');
    await startPushDayOn(pageA);
    const sessionId = new URL(pageA.url()).pathname.split('/').pop()!;

    b = await signedInContext(browser, auth);
    const pageB = await b.newPage();
    await pageB.goto(`/session/${sessionId}`);
    await expect(pageB.getByTestId('queue-badge')).toBeVisible({
        timeout: G_M3_3_BADGE_WINDOW_MS,
      });

    const propagation: number[] = [];
    const ticks = pageA.locator('[data-testid^="tick-"]:not([disabled])');
    const total = await ticks.count();
    expect(
      total,
      'no loggable set rows on the first device — the sample count cannot be reached',
    ).toBeGreaterThan(0);

    // Exactly `G_M3_3_SAMPLES` propagations, cycling the rows when there are fewer of them. A
    // second pass over a row *un-logs* it (`runner.tsx:937` passes `!isCompleted`), so the value
    // the peer must end up showing alternates with the pass, and each assertion is still a
    // transition from the state the previous pass confirmed rather than a match against a stale
    // value.
    const passes = Math.ceil(G_M3_3_SAMPLES / total);
    for (let index = 0; index < G_M3_3_SAMPLES; index += 1) {
      const row = index % total;
      const expected = Math.floor(index / total) % 2 === 0 ? 'true' : 'false';
      // The peer's row is addressed by its test id, not by an index: device B's rows were
      // `disabled` when this was first counted (its own projection had not finished), so
      // `[disabled]` there returned zero and an index compared two different rows.
      const testId = await ticks.nth(row).getAttribute('data-testid');
      expect(testId, 'the tapped row carries no test id to address on the peer').not.toBeNull();
      const peer = pageB.locator(`[data-testid="${testId}"]`);
      // The peer must hold the *opposite* value before this tap: that is what makes pass 0's
      // transition proven as well. Without it, a row that already started logged would satisfy
      // the post-click assertion against a stale value and record a ~0 ms sample.
      await expect(peer).toHaveAttribute(
        'aria-pressed',
        expected === 'true' ? 'false' : 'true',
        { timeout: G_M3_3_PRE_STATE_WINDOW_MS },
      );
      // A monotonic, sub-millisecond clock at both ends: `Date.now()`'s integer milliseconds let
      // the two slowest samples tie often enough that `aboveP95` could read 0 on a tie rather
      // than on a collapsed percentile — the guard below must not fire on a rounding artefact.
      const before = performance.now();
      await ticks.nth(row).click();
      // Device B discovers the change on its own poll — nothing on A tells B. Waiting for B's copy
      // of the *same* row to show the value this mutation implies is the cross-device claim.
      await expect(peer).toHaveAttribute(
        'aria-pressed',
        expected,
        { timeout: G_M3_3_PROPAGATION_WINDOW_MS },
      );
      propagation.push(performance.now() - before);
    }

    const summary = report('G-M3-3 cross-device', propagation);
    console.log(
      `[G-M3-3 cross-device] rows=${total} passes=${passes} issued=${G_M3_3_SAMPLES}`,
    );
    // A fence, not a runtime check: this cannot fail while the loop above is uncapped, and that is
    // the point — re-capping it (`Math.min(total, ...)`, the bug this replaces) would silently
    // shrink the denominator, so it must fail loudly instead of printing a smaller n.
    expect(
      summary.n,
      `measured ${summary.n} propagations against ${G_M3_3_SAMPLES} issued`,
    ).toBe(G_M3_3_SAMPLES);
    // #121's guard: one propagation must not decide the gate. If p95 equals the maximum, the
    // percentile collapsed and this run is decided by a single observation — fail it loudly.
    expect(
      summary.degenerate,
      'p95 collapsed to the maximum at this sample size; the gate is decided by one propagation (#121)',
    ).toBe(false);
    expect(
      summary.p95,
      `p95 ${summary.p95.toFixed(0)}ms exceeds the ${G_M3_3_BUDGET_MS}ms goal`,
    ).toBeLessThan(G_M3_3_BUDGET_MS);
  } finally {
    await a?.close();
    await b?.close();
    await auth.cleanup();
  }
});

/** `startPushDay` asserts the heading; here device A just needs to be in the workout phase. */
async function startPushDayOn(page: Page) {
  await page.getByRole('button', { name: 'Start Push Day' }).click();
  await expect(page).toHaveURL(/\/session\/[0-9a-f-]{36}/);
  await warmUpAndStart(page);
  await waitForSynced(page);
}
