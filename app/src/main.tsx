import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './design/fonts.css';
import './design/app.css';
import { App } from './App';

performance.mark('tbx:boot');
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
