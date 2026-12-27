import type { ReactNode } from 'react';

type LayoutProps = {
  title: string;
  subtitle: string;
  mode: 'edit' | 'preview';
  overlaysHidden?: boolean;
  classroomLoading?: boolean;
  hideHeader?: boolean;
  logoSrc?: string;
  onReturnHome?: () => void;
  headerControls?: ReactNode;
  sidebar?: ReactNode;
  contextPanel?: ReactNode;
  main: ReactNode;
};

function Layout({
  title,
  subtitle,
  mode,
  overlaysHidden = false,
  classroomLoading = false,
  hideHeader = false,
  logoSrc,
  onReturnHome,
  headerControls,
  sidebar,
  contextPanel,
  main
}: LayoutProps) {
  const logo = logoSrc ? <img src={logoSrc} alt="Udēēsa logo" className="app-logo" /> : null;
  return (
    <div
      className={`app-shell app-shell-${mode} ${overlaysHidden ? 'app-shell-overlays-hidden' : ''} ${classroomLoading ? 'app-shell-classroom-loading' : ''}`}
      aria-hidden={classroomLoading || undefined}
    >
      {!hideHeader ? (
        <header className="app-header">
          <div className="app-brand">
            {onReturnHome ? (
              <button type="button" className="home-logo" aria-label="Udēēsa home" title="Return home" onClick={onReturnHome}>
                {logo}
              </button>
            ) : logo}
            <div>
              <h1 className="app-title">{title}</h1>
              <p className="app-subtitle">{subtitle}</p>
            </div>
          </div>
          {headerControls ? <div className="app-header-controls">{headerControls}</div> : null}
        </header>
      ) : null}

      <div className={`app-body ${mode === 'preview' ? 'app-body-preview' : ''}`}>
        {mode === 'edit' && sidebar ? <aside className="sidebar">{sidebar}</aside> : null}
        <main className="main-content">{main}</main>
        {mode === 'edit' && contextPanel ? <aside className="context-panel">{contextPanel}</aside> : null}
      </div>
    </div>
  );
}

export default Layout;
