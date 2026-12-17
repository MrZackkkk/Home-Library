import { useEffect } from 'react';
import { LibraryWorkspace } from './pages/LibraryWorkspace';

export default function App() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const { pathname } = window.location;
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      window.history.replaceState({}, '', '/');
    }
  }, []);

  return <LibraryWorkspace />;
}
