import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { tokensAsCssVars } from './tokens';
import './styles.css';

const style = document.createElement('style');
style.setAttribute('data-blindspot-tokens', '');
style.textContent = tokensAsCssVars();
document.head.appendChild(style);

const root = document.getElementById('root');
if (!root) {
  throw new Error('Missing #root');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
