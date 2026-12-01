import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import App from './App.tsx';
import { requestPersistentStorage } from './db.ts';

// Ask the browser to keep our data even when storage runs low.
void requestPersistentStorage();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* BASE_URL is '/' in development and '/bread-app/' on GitHub Pages. */}
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
