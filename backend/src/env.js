// Loads backend/.env into process.env when the file exists. Node has a built-in loader for
// this, so the project doesn't need the dotenv package. On the host, the variables come
// from its settings instead.
const path = require('node:path');

try {
  process.loadEnvFile(path.join(__dirname, '../.env'));
} catch {
  // Production has no .env file, and that's expected.
}
