import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { useLiveUpdates, useMe } from './lib/queries';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { WeekPage } from './pages/WeekPage';
import { RulesPage } from './pages/RulesPage';
import { AdminPage } from './pages/AdminPage';
import { ScreenPage } from './pages/ScreenPage';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: true, retry: 1 } },
});

function App() {
  const { data: me, isLoading } = useMe();
  useLiveUpdates(Boolean(me));
  if (isLoading) return null;
  return (
    <Routes>
      <Route path="/login" element={me ? <Navigate to="/" replace /> : <LoginPage />} />
      {me ? (
        <Route element={<Layout me={me} />}>
          <Route index element={<WeekPage me={me} />} />
          <Route path="serien" element={<RulesPage me={me} />} />
          {me.role === 'admin' && <Route path="admin" element={<AdminPage me={me} />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      ) : (
        <Route path="*" element={<Navigate to="/login" replace />} />
      )}
    </Routes>
  );
}

// The office screen has no user session: render it standalone, before any login logic.
const isScreen = window.location.pathname === '/screen' || window.location.pathname.startsWith('/screen/');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        {isScreen ? <ScreenPage /> : <App />}
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
