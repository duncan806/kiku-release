import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@kiku/ui/styles.css';
import './styles/desktop.css';
import { App } from './app/App.tsx';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('[kiku] #root is missing from index.html');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
