import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Route, Routes } from 'react-router-dom';
import './index.css';

// Each route is its own chunk: the landing page doesn't download Fabric or the charts.
const Landing = lazy(() => import('./landing/Landing'));
const Workspace = lazy(() => import('./workspace/Workspace'));

const Loading = () => (
  <div className="flex h-dvh items-center justify-center bg-ink-900">
    <img src="/logo.svg" width={40} height={40} alt="Loading Sketch2Life" className="animate-pulse" />
  </div>
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/app" element={<Workspace />} />
          <Route path="*" element={<Landing />} />
        </Routes>
      </Suspense>
    </HashRouter>
  </StrictMode>,
);
