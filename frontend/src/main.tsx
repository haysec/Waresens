import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { setUiLanguage } from './i18n';
import { toUiLang } from './languages';
import './design/tokens.css';
import './styles.css';
import './rtl.css';

// Load the remembered interface language before the first render (no flash of the fallback).
let stored: string | null = null;
try { stored = localStorage.getItem('sensi-learning-lang'); } catch { /* storage unavailable */ }
void setUiLanguage(toUiLang(stored)).finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
});
