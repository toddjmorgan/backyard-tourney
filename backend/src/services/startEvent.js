const { query } = require('../db/pool');
const { generateRoundRobinMatches } = require('../bracket/roundRobin');
const { generateSingleElimMatches } = require('../bracket/singleElim');
const { notifyIfMatchReady } = require('./push');

async function startEvent(eventId) {
  const { rows: eventRows } = await query(`SELECT format, status FROM events WHERE id = $1`, [eventId]);
  if (eventRows.length === 0) throw new Error('Event not found');
  const { format, status } = eventRows[0];
  if (status !== 'draft') throw new Error('Event has already been started');

  const { rows: teamRows } = await query(`SELECT id FROM teams WHERE event_id = $1`, [eventId]);
  const teamIds = teamRows.map((r) => r.id);

  const generated =
    format === 'round_robin'
      ? generateRoundRobinMatches(teamIds)
      : generateSingleElimMatches(teamIds);

  // Pass 1: insert every match, tracking localId -> real DB id.
  const localToDbId = new Map();
  for (const m of generated) {
    const { rows } = await query(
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
      await query(`UPDATE matches SET next_match_id = $1 WHERE id = $2`, [
        localToDbId.get(m.nextMatchLocalId),
        localToDbId.get(m.localId),
      ]);
    }
  }

  await query(`UPDATE events SET status = 'active' WHERE id = $1`, [eventId]);

  // Round-1 matches with both team slots already filled (i.e. not a bye) are
  // ready to play immediately, so notify their players now. The event/match
  // rows above already committed successfully, so a push failure here must
  // not make startEvent look like it failed to its caller.
  for (const m of generated) {
    if (m.roundNumber === 1 && !m.bye) {
      try {
        await notifyIfMatchReady(localToDbId.get(m.localId));
      } catch (err) {
        console.error(`notifyIfMatchReady failed for match ${localToDbId.get(m.localId)}:`, err);
      }
    }
  }
}

module.exports = { startEvent };
