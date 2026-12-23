import { useState } from 'react';
import { request } from './api.js';

const KEY = 'krikbuzz-account';

// Some browsers block storage, in private windows for example. Then a login lasts until the page
// is closed, which is still better than no login at all.
function readAccount() {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

function storeAccount(account) {
  try {
    if (account) localStorage.setItem(KEY, JSON.stringify(account));
    else localStorage.removeItem(KEY);
  } catch { /* see above */ }
}

// Who is logged in on this device. user and token are null when nobody is.
export function useAccount() {
  const [account, setAccount] = useState(readAccount);

  function change(next) {
    setAccount(next);
    storeAccount(next);
  }

  return {
    user: account?.user ?? null,
    token: account?.token ?? null,
    logIn: async (form) => change(await request('/auth/login', { method: 'POST', body: form })),
    signUp: async (form) => change(await request('/auth/register', { method: 'POST', body: form })),
    logOut: () => change(null),
  };
}
