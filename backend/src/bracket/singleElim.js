function nextPowerOfTwo(n) {
  return Math.pow(2, Math.ceil(Math.log2(n)));
}

function generateSingleElimMatches(teamIds) {
  if (teamIds.length < 2) {
    throw new Error('Single elimination requires at least two teams');
  }

  const bracketSize = nextPowerOfTwo(teamIds.length);
  const byeCount = bracketSize - teamIds.length;

  // Slot teams into the bracket. `byeCount` is always strictly less than
  // half the bracket size (bracketSize is the smallest power of two >=
  // teamIds.length, so byeCount < teamIds.length whenever byeCount > 0),
  // which guarantees there are enough round-1 match slots to give each bye
  // its own match paired with a single real team. The first `byeCount`
  // teams each get a standalone bye slot (team, null); the remaining teams
  // are paired up normally two-by-two. This avoids padding all the byes to
  // the end of a single list and pairing consecutively, which would put two
  // `null` slots in the same match once byeCount >= 2 (a "match" with no
  // real team at all).
  const slots = [];
  for (let i = 0; i < byeCount; i++) {
    slots.push(teamIds[i], null);
  }
  for (let i = byeCount; i < teamIds.length; i++) {
    slots.push(teamIds[i]);
  }

  let localId = 0;
  const matches = [];
  let currentRound = [];

  // Round 1
  for (let i = 0; i < slots.length; i += 2) {
    const teamAId = slots[i];
    const teamBId = slots[i + 1];
    const isBye = teamAId === null || teamBId === null;
    currentRound.push({
      localId: localId++,
      roundNumber: 1,
      teamAId: teamAId ?? teamBId,
      teamBId: isBye ? null : teamBId,
      nextMatchLocalId: null,
      bye: isBye,
    });
  }
  matches.push(...currentRound);

  // Subsequent rounds: pair up winners of the previous round two-by-two.
  // Round 2+ matches always start with teamAId/teamBId as null, even where
  // one feeding match is a bye — advancing a bye winner into the next
  // round's slot is Task 8's job (confirming matches / next_match_id), not
  // this generator's.
  let roundNumber = 2;
  while (currentRound.length > 1) {
    const nextRound = [];
    for (let i = 0; i < currentRound.length; i += 2) {
      const match = {
        localId: localId++,
        roundNumber,
        teamAId: null,
        teamBId: null,
        nextMatchLocalId: null,
        bye: false,
      };
      currentRound[i].nextMatchLocalId = match.localId;
      currentRound[i + 1].nextMatchLocalId = match.localId;
      nextRound.push(match);
    }
    matches.push(...nextRound);
    currentRound = nextRound;
    roundNumber++;
  }

  return matches;
}

module.exports = { generateSingleElimMatches };
