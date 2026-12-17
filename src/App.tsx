import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { ReaderPage } from './pages/ReaderPage';

const AdminPage = lazy(() =>
  import('./pages/AdminPage').then((mod) => ({ default: mod.AdminPage }))
);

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
    return (
      <Suspense
        fallback={
          <div className="admin-auth-page">
            <div className="reader-loading">
              <Loader2 size={24} className="spin" />
              <span>Loading Admin Studio…</span>
            </div>
          </div>
        }
      >
        <AdminPage onNavigate={navigate} />
      </Suspense>
    );
  }

  return <ReaderPage onNavigate={navigate} />;
}
