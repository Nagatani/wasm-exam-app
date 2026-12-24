import { describe, it } from 'node:test';
import { expect } from './expect.ts';
import { deviceSignals, networkOf, type DeviceRow } from '../src/lib/attemptDevices.ts';
import { orderForStudent } from '../src/lib/taskOrder.ts';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 1, minute));
// Student n's attempt on their own PC of one room.
const own = (n: number, over: Partial<DeviceRow> = {}): DeviceRow => ({
  attemptId: `a${n}`,
  studentNumber: `s${n}`,
  deviceId: `d${n}`,
  ip: `10.0.1.${n}`,
  firstSeenAt: at(0),
  lastSeenAt: at(50),
  ...over,
});
const room = [1, 2, 3, 4, 5].map((n) => own(n));
const marks = (rows: DeviceRow[]) =>
  Object.fromEntries([...deviceSignals(rows)].flatMap(([id, s]) => (s.length ? [[id, s.map((x) => `${x.kind} ${x.detail}`)]] : [])));

describe('deviceSignals', () => {
  it('marks nothing when everyone sat at a PC of the room', () => {
    expect(marks(room)).toEqual({});
    expect(marks([])).toEqual({});
  });

  it('SEVERAL_DEVICES, and whether they were open at once', () => {
    const moved = own(1, { deviceId: 'x', firstSeenAt: at(50), lastSeenAt: at(59) });
    expect(marks([...room, moved])).toEqual({ a1: ['SEVERAL_DEVICES 2台'] });
    expect(marks([...room, { ...moved, firstSeenAt: at(20) }])).toEqual({
      a1: ['SEVERAL_DEVICES 2台・同時に開いていた時間がある'],
    });
    // The same browser at another address of the room is one device.
    expect(marks([...room, own(1, { ip: '10.0.1.99' })])).toEqual({});
  });

  it('SHARED_DEVICE names the others, unless half the class shares the PCs', () => {
    expect(marks([own(1), own(2, { deviceId: 'd1' }), own(3), own(4), own(5)])).toEqual({
      a1: ['SHARED_DEVICE s2 と同じ端末'],
      a2: ['SHARED_DEVICE s1 と同じ端末'],
    });
    const afternoon = [6, 7, 8, 9, 10].map((n) => own(n, { deviceId: `d${n - 5}` }));
    expect(marks([...room, ...afternoon])).toEqual({});
  });

  it('OTHER_NETWORK, only where nearly everyone is in one', () => {
    const outside = own(5, { ip: '203.0.113.9' });
    expect(marks([...room.slice(0, 4), outside])).toEqual({ a5: ['OTHER_NETWORK 203.0.113.9'] });
    // Too few students, or no usual network.
    expect(marks([own(1), own(2), own(3), outside])).toEqual({});
    expect(marks([own(1), own(2), own(3), outside, own(4, { ip: '198.51.100.1' })])).toEqual({});
  });

  it('networkOf', () => {
    expect(networkOf('192.0.2.7')).toBe('192.0.2');
    expect(networkOf('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2');
    expect(networkOf('2001:DB8::6')).toBe('2001:db8:0:0');
    expect(networkOf('::1')).toBe('0:0:0:0');
  });
});

describe('orderForStudent', () => {
  const tasks = ['a', 'b', 'c', 'd', 'e'].map((id, order) => ({ id, order }));

  it('keeps the order unless the exam changes it', () => {
    expect(orderForStudent({ shuffleTasks: false }, 'u1', tasks)).toEqual(tasks);
  });

  it('is fixed per student, differs between them, and numbers from 0', () => {
    const ids = (user: string, of = tasks) => orderForStudent({ shuffleTasks: true }, user, of).map((t) => t.id).join('');
    expect(ids('u1', [...tasks].reverse())).toBe(ids('u1'));
    expect(new Set(Array.from({ length: 20 }, (_, i) => ids(`u${i}`))).size > 10).toBe(true);
    expect(orderForStudent({ shuffleTasks: true }, 'u1', tasks).map((t) => t.order)).toEqual([0, 1, 2, 3, 4]);
    // A task added later leaves the others in the same order.
    expect(ids('u1', [...tasks, { id: 'f', order: 5 }]).replace('f', '')).toBe(ids('u1'));
  });
});
