// Sends a request to the API and returns its JSON. If that fails, it throws an Error with a
// message that can go straight on the screen: the server's own, or one about the connection.
export async function request(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body) headers['content-type'] = 'application/json';

  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: body && JSON.stringify(body) });
  } catch {
    throw new Error("Can't reach the server. Check your connection and try again.");
  }
  // While a new version is being put live, the host answers with a page of its own, not JSON.
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) throw Object.assign(new Error(json?.error ?? 'The server is busy. Try again in a moment.'), { status: res.status });
  return json;
}
