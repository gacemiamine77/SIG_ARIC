import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { UiProvider } from './i18n/UiContext.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <UiProvider>
    <App />
  </UiProvider>,
);
