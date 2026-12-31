import React from 'react';
import ReactDOM from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { OWN } from './services/ownWindow';
import './index.css';

// A link opens in the person's browser, never inside the app's own window,
// where it would take the place of the app.
window.addEventListener('click', (e) => {
  const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (e.defaultPrevented || !link || !/^(https?|mailto):/.test(link.href) || link.origin === location.origin) return;
  e.preventDefault();
  void invoke('open_link', { url: link.href });
});

// Only the one that this window needs: the other one would listen for dictated
// words and runs a second time.
void (OWN ? import('./TabsWindow') : import('./App')).then(({ default: Root }) =>
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <Root />
    </React.StrictMode>
  ),
);
