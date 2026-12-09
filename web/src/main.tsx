import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Bootstrap, SectionId } from '../../shared/types';
import { send, useBootstrap } from './api';
import './styles/app.css';
import { AccountsView, SourcesView } from './views/admin';
import { CyberView, ExplorationView, InfrastructureView, Overview, PlannedView, SpaceView } from './views/sections';

function useRoute(): string {
  const read = () => window.location.hash.replace(/^#\/?/, '') || 'overview';
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onChange = () => {
      setRoute(read());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

function Mark() {
  return (
    <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
      <circle cx="16" cy="16" r="10" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M16 3v6M16 23v6M3 16h6M23 16h6" stroke="currentColor" strokeWidth="2" />
      <circle cx="20.5" cy="11.5" r="3" fill="var(--accent)" />
    </svg>
  );
}

function Nav({ boot, route }: { boot: Bootstrap; route: string }) {
  const link = (id: string, label: string, note?: string) => (
    <li key={id}>
      <a href={`#/${id}`} aria-current={route === id ? 'page' : undefined}>
        <span>{label}</span>
        {note && <small>{note}</small>}
      </a>
    </li>
  );
  return (
    <nav className="nav" aria-label="Mission areas">
      <a className="nav__brand narrow" href="#/overview">
        <Mark />
        {boot.appName}
      </a>
      <ul className="nav__list">
        {link('overview', 'Overview')}
        {boot.sections.map((section) => link(section.id, section.short, section.phase === 2 && section.feeds.length === 0 ? 'Phase 2' : undefined))}
      </ul>
      <ul className="nav__list nav__list--foot">
        {link('sources', 'Data sources')}
        {boot.user.role === 'admin' && link('accounts', 'Accounts')}
        <li className="nav__user">
          <span>{boot.user.displayName}</span>
          <button
            type="button"
            className="button button--quiet"
            onClick={() => {
              void send('POST', '/auth/signout', {}).then(() => window.location.replace('/signin'));
            }}
          >
            Sign out
          </button>
        </li>
      </ul>
    </nav>
  );
}

function Page({ boot, route }: { boot: Bootstrap; route: string }) {
  if (route === 'overview') return <Overview boot={boot} />;
  if (route === 'sources') return <SourcesView />;
  if (route === 'accounts' && boot.user.role === 'admin') return <AccountsView boot={boot} />;
  const section = boot.sections.find((entry) => entry.id === (route as SectionId));
  if (!section) {
    return (
      <div className="view">
        <header className="view__head">
          <h1 className="narrow">That page does not exist</h1>
          <p>
            <a href="#/overview">Go to the overview</a>
          </p>
        </header>
      </div>
    );
  }
  switch (section.id) {
    case 'space-warfighting':
      return <SpaceView boot={boot} section={section} />;
    case 'exploration-lunar':
      return <ExplorationView boot={boot} section={section} />;
    case 'critical-infrastructure':
      return <InfrastructureView boot={boot} section={section} />;
    case 'lifecycle-cyber':
      return <CyberView boot={boot} section={section} />;
    default:
      return <PlannedView boot={boot} section={section} />;
  }
}

function App() {
  const { data: boot, error } = useBootstrap();
  const route = useRoute();
  if (error) {
    return (
      <p className="boot">
        The app could not load: {error}. <a href="/">Try again</a>
      </p>
    );
  }
  if (!boot) return <p className="boot">Loading Mission Watch.</p>;
  return (
    <div className="shell">
      <Nav boot={boot} route={route} />
      <main className="main" key={route}>
        <Page boot={boot} route={route} />
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
