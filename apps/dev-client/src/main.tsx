import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import '@xterm/xterm/css/xterm.css';
import './vendor/jmlab-ui/css/tokens.css';
import './vendor/jmlab-ui/css/primitives.css';
import './vendor/jmlab-ui/css/app-frame.css';
import './vendor/jmlab-ui/css/controls.css';
import './App.css';
import './vendor/jmlab-ui/css/flat-controls.css';
import './vendor/jmlab-ui/css/calm.css';
import { initTheme } from './theme.js';

// Light / dark, following the Workbench app: 'system' removes <html data-theme>
// so tokens.css follows prefers-color-scheme; light / dark pin the attribute.
initTheme();

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root element not found');

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
