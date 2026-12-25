/**
 * Milliseconds of processor spent on a calculation. The clock also counts the time spent waiting for the other programs: with eight of them, the same calculation goes from 53 to 478 ms by
 * the clock and stays at 51 ms here. A limit on the clock failed now and then on a busy machine.
 * @param {() => unknown} work a synchronous calculation
 */
export function cpuMs(work) {
  const before = process.cpuUsage();
  work();
  const { user, system } = process.cpuUsage(before);
  return (user + system) / 1000;
}
