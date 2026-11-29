// Shift this process's wall clock by FAKE_CLOCK_OFFSET_MS so the demo day
// reads as mid-afternoon whatever time the screenshots are taken.
const off = Number(process.env.FAKE_CLOCK_OFFSET_MS || 0);
if (off && !globalThis.__fakeClock) {
  globalThis.__fakeClock = true;
  const RealDate = Date;
  function FakeDate(...a) {
    if (!new.target) return new RealDate(RealDate.now() + off).toString();
    return a.length ? new RealDate(...a) : new RealDate(RealDate.now() + off);
  }
  FakeDate.prototype = RealDate.prototype;
  FakeDate.now = () => RealDate.now() + off;
  FakeDate.parse = RealDate.parse;
  FakeDate.UTC = RealDate.UTC;
  globalThis.Date = FakeDate;
}
