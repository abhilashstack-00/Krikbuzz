// Reads the JSON files in /seed (teams, the demo match, how a ball can happen, demo users).
const fs = require('node:fs');
const path = require('node:path');
const { buildContext } = require('./cricket/engine');

const SEED_DIR = path.join(__dirname, '../seed');

const readSeed = (name) => JSON.parse(fs.readFileSync(path.join(SEED_DIR, name), 'utf8'));

// The simulator's lookup tables, built from the seed files.
function loadContext() {
  return buildContext(readSeed('teams.json'), readSeed('match.json'), readSeed('deliveries.json'));
}

module.exports = { readSeed, loadContext };
