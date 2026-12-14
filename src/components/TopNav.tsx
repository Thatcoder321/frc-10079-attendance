import { Link, NavLink } from 'react-router-dom';
import { ThemeToggle } from './ThemeToggle';
import { useAuth } from '../context/AuthContext';
import { isFirebaseConfigured } from '../lib/firebase';

export function TopNav() {
  const { admin, unlockSession } = useAuth();

  return (
    <>
      <header className="sticky top-0 z-30 bg-surface border-b border-outline">
        <div className="max-w-6xl mx-auto px-gutter-md sm:px-gutter-lg min-h-[56px] sm:h-nav-height flex items-center justify-between gap-gutter-sm sm:gap-gutter-md">
          {/* Left: Team 10079 Logo + App Title */}
          <Link
            to="/"
            className="flex items-center gap-gutter-sm min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
          >
            <img
              src="/logo.svg"
              alt="FRC Team 10079 Logo"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded object-contain border border-outline bg-surface shrink-0"
            />
            <span className="font-title text-title-md text-on-surface hidden md:inline truncate">
              FRC Team 10079 · Attendance
            </span>
            <span className="font-title text-title-md text-on-surface md:hidden truncate">
              Team 10079
            </span>
          </Link>

          {/* Center: Underlined Navigation Tabs (Desktop / Tablet) */}
          <nav aria-label="Primary navigation" className="hidden sm:flex items-center h-full">
            <div className="flex items-center gap-gutter-md sm:gap-gutter-lg h-full">
              <NavLink
                to="/"
                end
                className={({ isActive }) =>
                  isActive
                    ? 'h-full inline-flex items-center border-b-2 border-primary text-on-primary-container px-gutter-xs transition-colors duration-state-change ease-state-change'
                    : 'h-full inline-flex items-center border-b-2 border-transparent text-on-surface-variant hover:text-on-surface px-gutter-xs transition-colors duration-state-change ease-state-change'
                }
              >
                <span className="font-label text-label-lg whitespace-nowrap">
                  Check In / Out
                </span>
              </NavLink>
              <NavLink
                to="/absence"
                className={({ isActive }) =>
                  isActive
                    ? 'h-full inline-flex items-center border-b-2 border-primary text-on-primary-container px-gutter-xs transition-colors duration-state-change ease-state-change'
                    : 'h-full inline-flex items-center border-b-2 border-transparent text-on-surface-variant hover:text-on-surface px-gutter-xs transition-colors duration-state-change ease-state-change'
                }
              >
                <span className="font-label text-label-lg whitespace-nowrap">
                  Absence / Tardy
                </span>
              </NavLink>
              <NavLink
                to="/stats"
                className={({ isActive }) =>
                  isActive
                    ? 'h-full inline-flex items-center border-b-2 border-primary text-on-primary-container px-gutter-xs transition-colors duration-state-change ease-state-change'
                    : 'h-full inline-flex items-center border-b-2 border-transparent text-on-surface-variant hover:text-on-surface px-gutter-xs transition-colors duration-state-change ease-state-change'
                }
              >
                <span className="font-label text-label-lg whitespace-nowrap">
                  My Stats
                </span>
              </NavLink>
            </div>
          </nav>

          {/* Right: Theme Toggle + Crisp Outlined Admin Pill */}
          <div className="flex items-center gap-gutter-xs sm:gap-gutter-sm shrink-0">
            <ThemeToggle />
            <Link
              to={admin || unlockSession ? '/admin' : '/admin/signin'}
              className="inline-flex items-center justify-center gap-gutter-xs px-3 sm:px-gutter-md py-1.5 sm:py-2 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change ease-state-change"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                {unlockSession && !admin ? 'lock_open' : 'admin_panel_settings'}
              </span>
              <span className="font-label text-label-sm sm:text-label-md whitespace-nowrap">
                {admin ? 'Admin Console' : unlockSession ? 'Unlock Console' : 'Admin Sign In'}
              </span>
            </Link>
          </div>
        </div>

        {/* Mobile Bottom Row Navigation Tabs */}
        <nav aria-label="Primary navigation mobile" className="sm:hidden border-t border-outline">
          <div className="grid grid-cols-3">
            <NavLink
              to="/"
              end
              className={({ isActive }) =>
                isActive
                  ? 'py-2.5 px-1 inline-flex items-center justify-center border-b-2 border-primary text-on-primary-container transition-colors duration-state-change ease-state-change'
                  : 'py-2.5 px-1 inline-flex items-center justify-center border-b-2 border-transparent text-on-surface-variant hover:text-on-surface transition-colors duration-state-change ease-state-change'
              }
            >
              <span className="font-label text-label-sm whitespace-nowrap">Check In / Out</span>
            </NavLink>
            <NavLink
              to="/absence"
              className={({ isActive }) =>
                isActive
                  ? 'py-2.5 px-1 inline-flex items-center justify-center border-b-2 border-primary text-on-primary-container transition-colors duration-state-change ease-state-change'
                  : 'py-2.5 px-1 inline-flex items-center justify-center border-b-2 border-transparent text-on-surface-variant hover:text-on-surface transition-colors duration-state-change ease-state-change'
              }
            >
              <span className="font-label text-label-sm whitespace-nowrap">Absence / Tardy</span>
            </NavLink>
            <NavLink
              to="/stats"
              className={({ isActive }) =>
                isActive
                  ? 'py-2.5 px-1 inline-flex items-center justify-center border-b-2 border-primary text-on-primary-container transition-colors duration-state-change ease-state-change'
                  : 'py-2.5 px-1 inline-flex items-center justify-center border-b-2 border-transparent text-on-surface-variant hover:text-on-surface transition-colors duration-state-change ease-state-change'
              }
            >
              <span className="font-label text-label-sm whitespace-nowrap">My Stats</span>
            </NavLink>
          </div>
        </nav>
      </header>

      {!isFirebaseConfigured && (
        <div className="bg-primary-container border-b border-outline px-gutter-md py-1.5 text-center">
          <p className="font-body text-body-sm text-on-primary-container">
            Local Demo Mode active. Add Firebase keys in{' '}
            <code className="font-mono text-mono-sm">.env</code> to enable live team sync &amp;
            registered admin accounts.
          </p>
        </div>
      )}
    </>
  );
}
