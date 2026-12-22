// An error that carries an HTTP status. A route throws one, and the error handler in app.js
// sends it back as { "error": message } with that status. Any other error becomes a 500.
class HttpError extends Error {
  constructor(status, message, headers = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

module.exports = { HttpError };
