import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceDeadline, toDeviceTime } from './serverClock.ts';

test('a device clock 5 minutes fast sees the deadline 5 minutes later on its own clock', () => {
  const serverNow = Date.parse('2026-12-13T10:00:00Z');
  const deadline = Date.parse('2026-12-13T10:30:00Z');
  const deviceNow = serverNow + 5 * 60_000;
  assert.equal(toDeviceTime(deadline, serverNow, deviceNow), deadline + 5 * 60_000);
  // The time left is the same as on the server.
  assert.equal(toDeviceTime(deadline, serverNow, deviceNow) - deviceNow, 30 * 60_000);
});

test('a slow device clock moves the deadline earlier', () => {
  const serverNow = Date.parse('2026-12-13T10:00:00Z');
  const deadline = Date.parse('2026-12-13T10:30:00Z');
  assert.equal(toDeviceTime(deadline, serverNow, serverNow - 90_000), deadline - 90_000);
});

test('deviceDeadline parses the API strings and falls back without serverNow', () => {
  const deviceNow = Date.parse('2026-12-13T10:01:00Z');
  assert.equal(
    deviceDeadline('2026-12-13T10:30:00.000Z', '2026-12-13T10:00:00.000Z', deviceNow),
    Date.parse('2026-12-13T10:31:00Z'),
  );
  assert.equal(deviceDeadline('2026-12-13T10:30:00.000Z', undefined, deviceNow), Date.parse('2026-12-13T10:30:00Z'));
  assert.equal(deviceDeadline('2026-12-13T10:30:00.000Z', 'garbage', deviceNow), Date.parse('2026-12-13T10:30:00Z'));
});
