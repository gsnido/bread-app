import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import App from './App.tsx';
import { requestPersistentStorage } from './db.ts';
import { startAutoSync } from './sync/sync.ts';

// Ask the browser to keep our data even when storage runs low.
void requestPersistentStorage();

// Sync with the server (if logged in) now, after edits, and whenever the network comes back.
startAutoSync();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* BASE_URL is '/' in development and '/bread-app/' on GitHub Pages. */}
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
