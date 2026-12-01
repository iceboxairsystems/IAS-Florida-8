/**
 * Node preload (`node --import`) for the e2e API, seed and outbox processes:
 * shifts the wall clock by E2E_CLOCK_OFFSET_MS so the whole run happens on a
 * known business day (a Saturday morning in Miami: after-hours pricing). Time
 * keeps flowing; only `Date.now()` and `new Date()` move. The browser uses the
 * same offset through Playwright's clock, and the tests through support/env.ts.
 */
const offset = Number(process.env.E2E_CLOCK_OFFSET_MS ?? '0');

if (Number.isFinite(offset) && offset !== 0) {
  const RealDate = globalThis.Date;
  class ShiftedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...args);
    }
    static now() {
      return RealDate.now() + offset;
    }
  }
  globalThis.Date = ShiftedDate;
}
