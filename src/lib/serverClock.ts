// A device clock can be minutes off. The countdown and the time-up hand-off
// compare a server timestamp (the attempt's deadline) with Date.now(), so the
// server sends its own "now" with the deadline and the page converts the
// deadline to this device's clock. Network latency makes the converted value
// late by at most the response time, which the server's 10-second grace for
// the time-up draft save covers.

export function toDeviceTime(serverTimeMs: number, serverNowMs: number, deviceNowMs: number): number {
  return serverTimeMs + (deviceNowMs - serverNowMs);
}

// The deadline from an API response on this device's clock (as an epoch ms);
// a response without serverNow (an older server) uses the deadline as is.
export function deviceDeadline(deadline: string, serverNow: string | undefined, deviceNowMs = Date.now()): number {
  const deadlineMs = new Date(deadline).getTime();
  if (!serverNow) return deadlineMs;
  const serverNowMs = new Date(serverNow).getTime();
  if (Number.isNaN(serverNowMs)) return deadlineMs;
  return toDeviceTime(deadlineMs, serverNowMs, deviceNowMs);
}
