import React from 'react';
import { createRoot } from 'react-dom/client';
import { FileRouter } from './kit';
import { initTheme } from './lib/theme';
import { App } from './App';
import './fonts.css';
import './style.css';
import './storefront.css';

// الوضع الليلي قبل أول رسم: الصفحة ما تبدأش بيضاء وتغمق بعد ثانية.
initTheme();

createRoot(document.getElementById('root')!).render(<FileRouter><App /></FileRouter>);
