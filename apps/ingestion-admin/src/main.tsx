import React from 'react';
import ReactDOM from 'react-dom/client';
import { ReferenceStudies } from './ReferenceStudies.js';
import App from './App.js';
import './styles.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {document.querySelector('meta[name="study-only"]') ? (
      <main>
        <ReferenceStudies />
      </main>
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
