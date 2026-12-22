import React from 'react';
import { createRoot } from 'react-dom/client';
import { AccessGate } from './features/settings/Access';
import './styles/base.css';
import './layouts/navigation.css';
import './styles/workspace.css';
import './styles/pages.css';
import './styles/responsive.css';
import './features/billing/billing.css';
import './features/modalities/studio.css';

createRoot(document.getElementById('root')!).render(<AccessGate />);
