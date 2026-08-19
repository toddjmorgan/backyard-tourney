const { withTransaction } = require('../db/pool');
const { generateRoundRobinMatches } = require('../bracket/roundRobin');
const { generateSingleElimMatches } = require('../bracket/singleElim');
const { notifyIfMatchReady } = require('./push');
const { advanceWinner } = require('./scoring');

async function startEvent(eventId) {
  // Everything that mutates the database happens inside one transaction, so
  // a failure partway through (or two concurrent start-taps racing each
  // other) can never leave a half-built bracket with the event still
  // 'draft', or let a retry/race insert a second full match set.
  const { generated, localToDbId, notifyMatchIds } = await withTransaction(async (client) => {
    const q = (text, params) => client.query(text, params);

    const { rows: eventRows } = await q(`SELECT format FROM events WHERE id = $1`, [eventId]);
    if (eventRows.length === 0) throw new Error('Event not found');
    const { format } = eventRows[0];

    // Atomically claim the draft->active transition as one of the very
    // first statements in the transaction: the WHERE clause re-checks
    // status under the row lock this UPDATE acquires, so two concurrent
    // start-taps (or a retry after a partial failure) can never both insert
    // a match set — the loser's UPDATE affects 0 rows once the winner
    // commits, and it fails cleanly with the same error a sequential
    // double-start already throws.
    const { rows: statusRows } = await q(
      `UPDATE events SET status = 'active' WHERE id = $1 AND status = 'draft' RETURNING id`,
      [eventId]
    );
    if (statusRows.length === 0) throw new Error('Event has already been started');

    const { rows: teamRows } = await q(`SELECT id FROM teams WHERE event_id = $1`, [eventId]);
    const teamIds = teamRows.map((r) => r.id);

    const generated =
      format === 'round_robin'
        ? generateRoundRobinMatches(teamIds)
        : generateSingleElimMatches(teamIds);

    // Pass 1: insert every match, tracking localId -> real DB id.
    const localToDbId = new Map();
    for (const m of generated) {
      const { rows } = await q(
        `INSERT INTO matches (event_id, round_number, team_a_id, team_b_id, bye, status, winner_team_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          eventId,
          m.roundNumber,
          m.teamAId,
          m.teamBId,
          m.bye,
          m.bye ? 'confirmed' : 'pending',
          m.bye ? m.teamAId : null,
        ]
      );
      localToDbId.set(m.localId, rows[0].id);
    }

    // Pass 2: wire up next_match_id now that every match has a real id.
    for (const m of generated) {
      if (m.nextMatchLocalId !== null) {
        await q(`UPDATE matches SET next_match_id = $1 WHERE id = $2`, [
          localToDbId.get(m.nextMatchLocalId),
          localToDbId.get(m.localId),
        ]);
      }
    }

    // Pass 3: byes are inserted already-confirmed with a winner, but nothing
    // else ever calls advanceWinner for them (confirmScore/overrideScore
    // only fire for matches that actually get reported/confirmed by
    // players). Push each bye's winner into its next_match_id now. This
    // runs with notify:false and the transaction-bound query function,
    // because notifyIfMatchReady reads via the module-level pool (a
    // separate, auto-committing connection) and would see stale
    // (pre-commit) data if called now; instead we collect the next match
    // ids here and notify them for real after the transaction commits below.
    const notifyMatchIds = new Set();
    for (const m of generated) {
      if (m.bye) {
        const nextMatchId = await advanceWinner(localToDbId.get(m.localId), { queryFn: q, notify: false });
        if (nextMatchId) notifyMatchIds.add(nextMatchId);
      }
    }

    return { generated, localToDbId, notifyMatchIds };
  });

  // Round-1 matches with both team slots already filled (i.e. not a bye) are
  // ready to play immediately, so notify their players now. Also notify any
  // match a bye advanced a winner into during Pass 3 above (deferred until
  // now so the read sees the committed data — see the comment there;
  // deduped via the Set so a match fed by two byes, e.g. the 5-team/3-bye
  // case, gets notified exactly once instead of twice). The transaction
  // above already committed successfully, so a push failure here must not
  // make startEvent look like it failed to its caller.
  for (const m of generated) {
    if (m.roundNumber === 1 && !m.bye) {
      notifyMatchIds.add(localToDbId.get(m.localId));
    }
  }
  for (const matchId of notifyMatchIds) {
    try {
      await notifyIfMatchReady(matchId);
    } catch (err) {
      console.error(`notifyIfMatchReady failed for match ${matchId}:`, err);
    }
  }
}

module.exports = { startEvent };
