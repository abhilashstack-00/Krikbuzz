// Chat messages in the database.

const SHOWN = 50; // how far back a visitor can read

const toMessage = (row) => ({
  id: Number(row.id), matchId: row.match_id, userId: Number(row.user_id), name: row.name, text: row.text, at: row.created_at,
});

async function saveMessage(pool, matchId, user, text) {
  const { rows: [row] } = await pool.query(
    'INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING id, match_id, user_id, text, created_at',
    [matchId, user.id, text]
  );
  return toMessage({ ...row, name: user.name });
}

// The last 50, oldest first.
async function latestMessages(pool, matchId) {
  const { rows } = await pool.query(
    `SELECT c.id, c.match_id, c.user_id, c.text, c.created_at, u.name
       FROM chat_messages c JOIN users u ON u.id = c.user_id
      WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT $2`,
    [matchId, SHOWN]
  );
  return rows.reverse().map(toMessage);
}

module.exports = { saveMessage, latestMessages };
