import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEARNING_UNITS,
  objectiveLabel,
  scaffoldStatement,
  scaffoldTasks,
} from './learningUnits.ts';
import { LANGUAGE_TEMPLATE, isUntouchedTemplate } from './language.ts';
import { SCAFFOLD_TODO_MARK, countScaffoldTodos } from '../../shared/scaffold.js';

describe('learning units', () => {
  it('have unique ids and names, and at least one example ねらい each', () => {
    assert.equal(new Set(LEARNING_UNITS.map((u) => u.id)).size, LEARNING_UNITS.length);
    assert.equal(new Set(LEARNING_UNITS.map((u) => u.name)).size, LEARNING_UNITS.length);
    for (const u of LEARNING_UNITS) assert.ok(u.objectives.length > 0, u.name);
  });

  it('every unit name fits the server limit (40 chars) and every ねらい the 500-char one', () => {
    for (const u of LEARNING_UNITS) {
      assert.ok(u.name.length <= 40);
      for (const o of u.objectives) assert.ok(o.length <= 500);
    }
  });
});

describe('scaffoldStatement', () => {
  it('marks every place left to write', () => {
    const s = scaffoldStatement();
    assert.ok(s.includes(SCAFFOLD_TODO_MARK));
    assert.equal(countScaffoldTodos(s), 4);
    for (const h of ['【問題】', '【入力形式】', '【出力形式】', '【制約】']) assert.ok(s.includes(h), h);
  });
});

describe('scaffoldTasks', () => {
  it('numbers tasks per 単元 across the plan and uses the untouched language template', () => {
    const result = scaffoldTasks(
      [
        { unit: '条件分岐', description: ' if 文で分岐できる ', taskCount: 2, pointsPerTask: 10 },
        { unit: '繰り返し', description: 'for 文', taskCount: 1, pointsPerTask: 5 },
        { unit: '条件分岐', description: '論理演算子', taskCount: 1, pointsPerTask: 20 },
        { unit: '実数の計算', description: '誤差', taskCount: 1, pointsPerTask: 10 },
      ],
      'PYTHON',
    );
    assert.deepEqual(
      result.map((o) => o.tasks.map((t) => t.title)),
      [['条件分岐 1', '条件分岐 2'], ['繰り返し 1'], ['条件分岐 3'], ['実数の計算 1']],
    );
    assert.equal(result[0]!.description, 'if 文で分岐できる');
    assert.equal(result[0]!.tasks[0]!.starterCode, LANGUAGE_TEMPLATE.PYTHON);
    assert.ok(isUntouchedTemplate(result[0]!.tasks[0]!.starterCode));
    assert.deepEqual(result[0]!.tasks[0]!.tags, ['条件分岐']);
    assert.equal(result[2]!.tasks[0]!.points, 20);
    assert.equal(result[3]!.tasks[0]!.comparisonMode, 'FLOAT');
  });

  it('a ねらい without a 単元 is titled ねらい n and has no tag; zero tasks is allowed', () => {
    const [a, b] = scaffoldTasks(
      [
        { unit: '  ', description: 'x', taskCount: 1, pointsPerTask: 0 },
        { unit: '自由', description: 'y', taskCount: 0, pointsPerTask: 10 },
      ],
      'C',
    );
    assert.equal(a!.unit, '');
    assert.equal(a!.tasks[0]!.title, 'ねらい 1');
    assert.deepEqual(a!.tasks[0]!.tags, []);
    assert.equal(a!.tasks[0]!.comparisonMode, 'EXACT');
    assert.deepEqual(b!.tasks, []);
  });
});

describe('objectiveLabel', () => {
  it('numbers from 1 and adds the 単元 when there is one', () => {
    assert.equal(objectiveLabel(0, '条件分岐'), 'ねらい1（条件分岐）');
    assert.equal(objectiveLabel(2, ''), 'ねらい3');
  });
});
