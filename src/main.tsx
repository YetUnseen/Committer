import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles/globals.css';

// Recover once if a freshly deployed build invalidated a previously cached lazy chunk
window.addEventListener('vite:preloadError', () => {
  const key = 'committer_chunk_reload';
  if (!window.sessionStorage.getItem(key)) {
    window.sessionStorage.setItem(key, '1');
    window.location.reload();
  }
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
