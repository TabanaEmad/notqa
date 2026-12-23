import React from 'react';
import { createRoot } from 'react-dom/client';
import { FileRouter } from './kit';
import { initTheme, isStoreLink } from './lib/theme';
import { App } from './App';
import './fonts.css';
import './style.css';
import './storefront.css';

// الوضع الليلي قبل أول رسم، ولو الصفحة صفحة متجر أو كارت عميل بس: التطبيق
// نفسه بيفضل نهاري، والصفحة بتشمّل الوضع بنفسها لما تفتح.
if (isStoreLink()) initTheme();

createRoot(document.getElementById('root')!).render(<FileRouter><App /></FileRouter>);
