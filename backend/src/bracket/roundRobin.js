function generateRoundRobinMatches(teamIds) {
  if (teamIds.length < 2) {
    throw new Error('Round robin requires at least two teams');
  }
  const matches = [];
  let localId = 0;
  for (let i = 0; i < teamIds.length; i++) {
    for (let j = i + 1; j < teamIds.length; j++) {
      matches.push({
        localId: localId++,
        roundNumber: 1,
        teamAId: teamIds[i],
        teamBId: teamIds[j],
        nextMatchLocalId: null,
        bye: false,
      });
    }
  }
  return matches;
}

module.exports = { generateRoundRobinMatches };
