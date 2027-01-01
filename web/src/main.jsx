import '@fontsource-variable/geist';
import '@fontsource-variable/bodoni-moda/opsz.css';
import '@fontsource-variable/bodoni-moda/opsz-italic.css';
import './styles.css';
import { createContext, lazy, Suspense, useContext, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useNavigate, useParams } from 'react-router';
import { MotionConfig } from 'motion/react';
import { api } from './api.js';
import { Button, Sky, Toasts } from './ui.jsx';
import Guest from './Guest.jsx';
import Login from './Login.jsx';

// Guests on venue wifi only download the guest page.
const Studio = lazy(() => import('./Studio.jsx'));
const Admin = lazy(() => import('./Admin.jsx'));
const Wall = lazy(() => import('./Wall.jsx'));

const Session = createContext();
export const useSession = () => useContext(Session);
export const Loading = () => <div className="loading"><span className="spin" /></div>;

function Private({ role, children }) {
  const [user, setUser] = useState(), [down, setDown] = useState(''), [tries, setTries] = useState(0);
  const nav = useNavigate();
  useEffect(() => {
    setDown('');
    api('/me').then(setUser, (e) => (e.status === 401 ? setUser(null) : setDown(e.message))); // no signal is not signed out
  }, [tries]);
  useEffect(() => {
    const out = () => setUser(null);
    addEventListener('signed-out', out);
    return () => removeEventListener('signed-out', out);
  }, []);
  if (user === undefined) return down ? <main className="notice"><p>{down}</p><Button icon="retry" onClick={() => setTries((n) => n + 1)}>Try again</Button></main> : <Loading />;
  if (!user) return <Login admin={role === 'admin'} onLogin={(u) => { setUser(u); if (role && u.role !== role) nav(home(u), { replace: true }); }} />;
  if (role && user.role !== role) return <Navigate to={home(user)} replace />;
  const signOut = async () => { await api('/logout', { method: 'POST' }).catch(() => {}); nav(user.role === 'admin' ? '/admin' : '/login'); setUser(null); };
  return <Session.Provider value={{ user, signOut }}><Suspense fallback={<Loading />}>{children}</Suspense></Session.Provider>;
}
export const home = (u) => (u.role === 'admin' ? '/admin' : '/studio');
const Mine = () => <Studio id={useSession().user.eventId} />;
const Theirs = () => { const { id } = useParams(); return <Studio key={id} id={id} />; };
const WallFor = () => <Wall id={useParams().id} />;
const LoginRoute = () => { const nav = useNavigate(); return <Login onLogin={(u) => nav(home(u))} />; };

createRoot(document.getElementById('root')).render(
  <MotionConfig reducedMotion="user">
    <BrowserRouter>
      <Sky />
      <Toasts>
        <Routes>
          <Route path="/e/:code" element={<Guest />} />
          <Route path="/login" element={<LoginRoute />} />
          <Route path="/studio" element={<Private role="host"><Mine /></Private>} />
          <Route path="/admin" element={<Private role="admin"><Admin /></Private>} />
          <Route path="/admin/:id" element={<Private role="admin"><Theirs /></Private>} />
          <Route path="/wall/:id" element={<Private><WallFor /></Private>} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Toasts>
    </BrowserRouter>
  </MotionConfig>,
);
