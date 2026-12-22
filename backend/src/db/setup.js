// Creates the tables and loads the seed data. Safe to run again at any time:
// teams, players and the match are updated in place, existing users are left alone,
// and the match's status, loop and seq counter are never touched.
//
//   npm run db:setup

const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { readSeed } = require('../seed');

async function setup(pool) {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(schema);

  const { teams } = readSeed('teams.json');
  const { match } = readSeed('match.json');
  const { users } = readSeed('users.json');

  // Hash before opening the transaction, so it isn't held open during slow bcrypt work.
  const hashed = await Promise.all(users.map(async (u) => ({ ...u, hash: await bcrypt.hash(u.password, 10) })));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    for (const t of teams) {
      await client.query(
        `INSERT INTO teams (id, name, short, color, home_ground) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, short = EXCLUDED.short,
           color = EXCLUDED.color, home_ground = EXCLUDED.home_ground`,
        [t.id, t.name, t.short, t.color, t.homeGround]
      );
      for (const p of t.players) {
        await client.query(
          `INSERT INTO players (id, team_id, name, role, batting_order, bat_skill, bowl_type, bowl_skill)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (id) DO UPDATE SET team_id = EXCLUDED.team_id, name = EXCLUDED.name, role = EXCLUDED.role,
             batting_order = EXCLUDED.batting_order, bat_skill = EXCLUDED.bat_skill,
             bowl_type = EXCLUDED.bowl_type, bowl_skill = EXCLUDED.bowl_skill`,
          [p.id, t.id, p.name, p.role, p.battingOrder, p.bat.skill, p.bowl?.type ?? null, p.bowl?.skill ?? null]
        );
      }
    }

    await client.query(
      `INSERT INTO matches (id, home_team, away_team, venue, overs_per_innings) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET home_team = EXCLUDED.home_team, away_team = EXCLUDED.away_team,
         venue = EXCLUDED.venue, overs_per_innings = EXCLUDED.overs_per_innings`,
      [match.id, match.home, match.away, match.venue, match.oversPerInnings]
    );

    for (const u of hashed) {
      await client.query(
        `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) DO NOTHING`,
        [u.email.toLowerCase(), u.hash, u.name, u.role]
      );
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  return { teams: teams.length, players: teams.reduce((n, t) => n + t.players.length, 0), match: match.id, users: users.length };
}

module.exports = { setup };

if (require.main === module) {
  const pool = require('./pool');
  setup(pool)
    .then((r) => console.log(`[db] schema ready; seeded ${r.teams} teams, ${r.players} players, match '${r.match}', ${r.users} users`))
    .catch((err) => { console.error('[db] setup failed:', err.message); process.exitCode = 1; })
    .finally(() => pool.end());
}
