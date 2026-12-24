import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ApiError } from '../api/client.ts';
import { answerEditConflict, askEditConflict, currentEditConflict } from './editConflict.ts';

const refused = (name: string) =>
  new ApiError('x', 409, { conflict: { updatedBy: '山田', fields: [{ name, label: name, current: 'theirs' }] } });

describe('askEditConflict', () => {
  it('asks nothing about any other failure', async () => {
    assert.equal(await askEditConflict(new ApiError('x', 409, { error: 'x' }), {}), null);
    assert.equal(await askEditConflict(new ApiError('x', 500), {}), null);
    assert.equal(await askEditConflict(new Error('x'), {}), null);
    assert.equal(currentEditConflict(), null);
  });

  it('asks about several one after the other', async () => {
    const first = askEditConflict(refused('title'), { title: 'mine' });
    const second = askEditConflict(refused('input'), { input: 'mine' });
    assert.equal(currentEditConflict()?.fields[0]!.name, 'title');
    answerEditConflict('theirs');
    assert.deepEqual(await first, { choice: 'theirs', current: { title: 'theirs' } });
    assert.equal(currentEditConflict()?.fields[0]!.name, 'input');
    answerEditConflict(null);
    assert.equal(await second, null);
    assert.equal(currentEditConflict(), null);
  });
});
