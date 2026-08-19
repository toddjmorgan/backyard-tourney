const { generateSingleElimMatches } = require('../../src/bracket/singleElim');

test('power-of-two team count has no byes', () => {
  const matches = generateSingleElimMatches([1, 2, 3, 4]);
  expect(matches.filter((m) => m.bye)).toHaveLength(0);
  expect(matches.filter((m) => m.roundNumber === 1)).toHaveLength(2);
  expect(matches.filter((m) => m.roundNumber === 2)).toHaveLength(1);
});

test('non-power-of-two team count gets byes in round 1', () => {
  const matches = generateSingleElimMatches([1, 2, 3]);
  const round1 = matches.filter((m) => m.roundNumber === 1);
  expect(round1).toHaveLength(2);
  expect(round1.filter((m) => m.bye)).toHaveLength(1);
});

test('every non-final match points to a next match in the following round', () => {
  const matches = generateSingleElimMatches([1, 2, 3, 4]);
  const byId = new Map(matches.map((m) => [m.localId, m]));
  const finalRound = Math.max(...matches.map((m) => m.roundNumber));
  for (const m of matches) {
    if (m.roundNumber < finalRound) {
      expect(m.nextMatchLocalId).not.toBeNull();
      expect(byId.get(m.nextMatchLocalId).roundNumber).toBe(m.roundNumber + 1);
    } else {
      expect(m.nextMatchLocalId).toBeNull();
    }
  }
});

test('throws on fewer than two teams', () => {
  expect(() => generateSingleElimMatches([1])).toThrow();
});

// Regression coverage beyond the prescribed cases above: when a bracket needs
// more than one bye (bracketSize - teamIds.length >= 2), a naive
// "pad the team list with trailing nulls, then pair consecutively" approach
// produces a phantom match where BOTH slots are null (no real team in a
// round-1 match at all). These tests pin down that every bye match carries
// exactly one real team, and that every input team appears in exactly one
// round-1 match, for several team counts spanning multiple bye scenarios.
describe('bye placement never produces a match with no real team', () => {
  test.each([
    [3, 1], // bracketSize 4, byeCount 1
    [5, 3], // bracketSize 8, byeCount 3
    [6, 2], // bracketSize 8, byeCount 2
    [7, 1], // bracketSize 8, byeCount 1
    [9, 7], // bracketSize 16, byeCount 7
  ])('%i teams (byeCount %i)', (teamCount, expectedByeCount) => {
    const teamIds = Array.from({ length: teamCount }, (_, i) => i + 1);
    const matches = generateSingleElimMatches(teamIds);
    const round1 = matches.filter((m) => m.roundNumber === 1);
    const byes = round1.filter((m) => m.bye);

    expect(byes).toHaveLength(expectedByeCount);
    for (const m of round1) {
      // Every round-1 match must have a real team in teamAId (bye or not).
      expect(m.teamAId).not.toBeNull();
      if (m.bye) {
        expect(m.teamBId).toBeNull();
      } else {
        expect(m.teamBId).not.toBeNull();
      }
    }

    // Every input team appears in exactly one round-1 match, no duplicates,
    // no team dropped.
    const seenTeams = round1.flatMap((m) => [m.teamAId, m.teamBId]).filter((t) => t !== null);
    expect(seenTeams.sort((a, b) => a - b)).toEqual([...teamIds].sort((a, b) => a - b));
  });
});
