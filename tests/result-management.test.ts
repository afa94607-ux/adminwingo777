import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DEMO_RULESET,
  WINGO_MODES,
  classifyNumber,
  deriveWinningNumber,
  evaluateBetOutcome,
  generateSeedCommitment,
  getRoundSchedule,
  incrementPeriodId,
  isValidPeriodId,
  verifySeedCommitment,
  type WinGoMode,
} from '../src/server/rules.ts';

test('All 9 selectable numbers (1-9) and 0 match exact WinGo color, size, and parity rules', () => {
  const expected: Record<number, { colors: string[]; size: string; odd: boolean }> = {
    0: { colors: ['red', 'violet'], size: 'small', odd: false },
    1: { colors: ['green'], size: 'small', odd: true },
    2: { colors: ['red'], size: 'small', odd: false },
    3: { colors: ['green'], size: 'small', odd: true },
    4: { colors: ['red'], size: 'small', odd: false },
    5: { colors: ['green', 'violet'], size: 'big', odd: true },
    6: { colors: ['red'], size: 'big', odd: false },
    7: { colors: ['green'], size: 'big', odd: true },
    8: { colors: ['red'], size: 'big', odd: false },
    9: { colors: ['green'], size: 'big', odd: true },
  };

  for (let n = 0; n <= 9; n++) {
    const cls = classifyNumber(n, DEFAULT_DEMO_RULESET);
    assert.deepEqual(cls.colors, expected[n].colors, `Color mismatch for ${n}`);
    assert.equal(cls.size, expected[n].size, `Size mismatch for ${n}`);
    assert.equal(n % 2 === 1, expected[n].odd, `Parity mismatch for ${n}`);
  }
});

test('All four WinGo game modes maintain independent Period ID sequences and durations', () => {
  const modes: WinGoMode[] = ['30s', '1m', '3m', '5m'];
  const expectedDurations: Record<WinGoMode, number> = {
    '30s': 30,
    '1m': 60,
    '3m': 180,
    '5m': 300,
  };
  const now = Date.UTC(2026, 11, 11, 5, 0, 10);
  const periodIds = new Set<string>();

  for (const mode of modes) {
    assert.equal(WINGO_MODES[mode].durationSeconds, expectedDurations[mode]);
    const current = getRoundSchedule(mode, now);
    assert.equal(isValidPeriodId(current.periodId), true);
    assert.equal(periodIds.has(current.periodId), false, `Duplicate periodId across modes for ${mode}`);
    periodIds.add(current.periodId);

    const next = incrementPeriodId(current.periodId);
    assert.equal(isValidPeriodId(next), true);
    assert.equal(BigInt(next), BigInt(current.periodId) + 1n);
  }
});

test('Invalid Period IDs are rejected', () => {
  assert.equal(isValidPeriodId(''), false);
  assert.equal(isValidPeriodId('abc'), false);
  assert.equal(isValidPeriodId('2026'), false);
  assert.equal(isValidPeriodId('20261209016405'), true);
});

test('CSPRNG commitment and deterministic winning number derivation prevent outcome tampering', () => {
  const periodId = '20261209023200';
  const { seed, hash } = generateSeedCommitment();
  assert.equal(verifySeedCommitment(seed, hash), true);
  assert.equal(verifySeedCommitment(`${seed}tampered`, hash), false);

  const num1 = deriveWinningNumber(seed, periodId);
  const num2 = deriveWinningNumber(seed, periodId);
  assert.equal(num1, num2);
  assert.ok(num1 >= 0 && num1 <= 9 && Number.isInteger(num1));
});

test('Settlement outcome matches published winning number across color, size, and exact number bets', () => {
  // Published number 5 = Green + Violet, Big
  const colorGreen = evaluateBetOutcome('color', 'green', 100, 5, DEFAULT_DEMO_RULESET);
  assert.equal(colorGreen.status, 'won');
  assert.equal(colorGreen.payout, 150); // 1.5x on violet split

  const sizeBig = evaluateBetOutcome('size', 'big', 100, 5, DEFAULT_DEMO_RULESET);
  assert.equal(sizeBig.status, 'won');
  assert.equal(sizeBig.payout, 200);

  const exactNum = evaluateBetOutcome('number', '5', 100, 5, DEFAULT_DEMO_RULESET);
  assert.equal(exactNum.status, 'won');
  assert.equal(exactNum.payout, 900);

  const losingBet = evaluateBetOutcome('color', 'red', 100, 5, DEFAULT_DEMO_RULESET);
  assert.equal(losingBet.status, 'lost');
  assert.equal(losingBet.payout, 0);
});
