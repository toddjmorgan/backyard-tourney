const { generateRoundRobinMatches } = require('../../src/bracket/roundRobin');

test('generates one match per unique team pair', () => {
  const matches = generateRoundRobinMatches([1, 2, 3, 4]);
  expect(matches).toHaveLength(6); // C(4,2)
  const pairs = matches.map((m) => [m.teamAId, m.teamBId].sort().join('-'));
  expect(new Set(pairs).size).toBe(6);
});

test('throws on fewer than two teams', () => {
  expect(() => generateRoundRobinMatches([1])).toThrow();
});
