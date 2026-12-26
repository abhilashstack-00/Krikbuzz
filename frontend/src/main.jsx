import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/anek-latin/standard.css';
import './styles.css';
import { App } from './App.jsx';

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);

// Keeps the site on this device, so it opens without a connection. Only in the finished build: while
// you work on the site, the copy would hide your changes. Browsers without it just need a connection.
if (import.meta.env.PROD) {
  navigator.serviceWorker?.register('/sw.js').catch((err) => console.warn('The site needs a connection to open:', err.message));
}
