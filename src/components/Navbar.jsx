import { useState } from 'react';
import { Link, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import './Navbar.css';

export default function Navbar({ onQuickLog, onShareThoughts, onCreateReadList }) {
  const { currentUser, logout } = useAuth();
  const navigate                = useNavigate();
  const location                = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  // Determine which button to show based on current route
  const isJournalsPage = location.pathname === '/journals';
  const isReadListsPage = location.pathname === '/readlists';
  const isQuickLogPage = ['/dashboard', '/diary', '/discover', '/search'].some(
    (path) => location.pathname === path
  );

  const handleLogout = async () => {
    setMenuOpen(false);
    await logout();
    navigate('/');
  };

  const initials = currentUser?.displayName
    ? currentUser.displayName.slice(0, 2).toUpperCase()
    : '?';

  return (
    <nav className="navbar">
      <div className="navbar-inner">
        {/* Logo */}
        <Link to={currentUser ? '/dashboard' : '/'} className="navbar-logo">
          PanelLog
        </Link>

        {/* Mobile toggle */}
        {currentUser && (
          <button
            className="navbar-toggle"
            aria-label="Toggle menu"
            onClick={() => setMenuOpen((o) => !o)}
          >
            {menuOpen ? '✕' : '☰'}
          </button>
        )}

        {/* Nav links (authenticated) */}
        {currentUser && (
          <ul className={`navbar-links ${menuOpen ? 'open' : ''}`}>
            <li>
              <NavLink to="/dashboard" onClick={() => setMenuOpen(false)}>
                Dashboard
              </NavLink>
            </li>
            <li>
              <NavLink to="/diary" onClick={() => setMenuOpen(false)}>
                My Diary
              </NavLink>
            </li>
            <li>
              <NavLink to="/discover" onClick={() => setMenuOpen(false)}>
                Discover
              </NavLink>
            </li>
            <li>
              <NavLink to="/search" onClick={() => setMenuOpen(false)}>
                Search
              </NavLink>
            </li>
            <li>
              <NavLink to="/readlists" onClick={() => setMenuOpen(false)}>
                Read Lists
              </NavLink>
            </li>
            <li>
              <NavLink to="/journals" onClick={() => setMenuOpen(false)}>
                Journals
              </NavLink>
            </li>
            <li>
              <NavLink to={`/profile/${currentUser.uid}`} onClick={() => setMenuOpen(false)}>
                My Profile
              </NavLink>
            </li>
            <li className="navbar-mobile-only navbar-mobile-user">
              <Link to={`/profile/${currentUser.uid}`} onClick={() => setMenuOpen(false)}>
                <span className="navbar-mobile-avatar">{initials}</span>
                <span>{currentUser.displayName || 'Reader'}</span>
              </Link>
            </li>
            {(isJournalsPage && onShareThoughts) && (
              <li className="navbar-mobile-only navbar-mobile-action">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onShareThoughts();
                  }}
                >
                  Share Your Thoughts
                </button>
              </li>
            )}
            {(isReadListsPage && onCreateReadList) && (
              <li className="navbar-mobile-only navbar-mobile-action">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onCreateReadList();
                  }}
                >
                  + Create Read List
                </button>
              </li>
            )}
            {isQuickLogPage && (
              <li className="navbar-mobile-only navbar-mobile-action">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onQuickLog();
                  }}
                >
                  + Log Comic
                </button>
              </li>
            )}
            <li className="navbar-mobile-logout">
              <button type="button" onClick={handleLogout}>
                Sign Out
              </button>
            </li>
          </ul>
        )}

        {/* Right area */}
        <div className="navbar-right">
          {currentUser ? (
            <>
              {/* Context-aware CTA button */}
              {isJournalsPage && onShareThoughts && (
                <button className="btn btn-primary btn-sm" onClick={onShareThoughts}>
                  Share Your Thoughts
                </button>
              )}
              {isReadListsPage && onCreateReadList && (
                <button className="btn btn-primary btn-sm" onClick={onCreateReadList}>
                  + Create Read List
                </button>
              )}
              {isQuickLogPage && (
                <button className="btn btn-primary btn-sm" onClick={onQuickLog}>
                  + Log Comic
                </button>
              )}
              <Link
                to={`/profile/${currentUser.uid}`}
                className="navbar-avatar"
                title={`View your profile — ${currentUser.displayName}`}
              >
                {initials}
              </Link>
              <button className="btn btn-ghost btn-sm" onClick={handleLogout}>
                Sign Out
              </button>
            </>
          ) : (
            <>
              <Link to="/login"    className="btn btn-ghost btn-sm">Sign In</Link>
              <Link to="/register" className="btn btn-primary btn-sm">Get Started</Link>
            </>
          )}
        </div>
      </div>
    </nav>
  );
}
