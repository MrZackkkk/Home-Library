import { useCallback, useEffect, useState } from 'react';
import { AdminPage } from './pages/AdminPage';
import { ReaderPage } from './pages/ReaderPage';

function getCurrentPath(): string {
  if (typeof window === 'undefined') return '/';
  return window.location.pathname || '/';
}

export default function App() {
  const [pathname, setPathname] = useState<string>(getCurrentPath);

  useEffect(() => {
    const onPopState = () => {
      setPathname(getCurrentPath());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    if (typeof window === 'undefined') return;
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
      setPathname(nextPath);
      window.scrollTo({ top: 0 });
    }
  }, []);

  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/');

  if (isAdminRoute) {
    return <AdminPage onNavigate={navigate} />;
  }

  return <ReaderPage onNavigate={navigate} />;
}
