import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { subscribeToNotifications, markAllNotificationsRead } from '../firebase/services';
import './Navbar.css';

function timeAgo(value) {
  if (!value) return '';
  const d = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const diff = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export default function Navbar({ onQuickLog, onShareThoughts, onCreateReadList, theme, onToggleTheme }) {
  const { currentUser, logout } = useAuth();
  const navigate                = useNavigate();
  const location                = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef(null);

  const isJournalsPage  = location.pathname === '/journals';
  const isReadListsPage = location.pathname === '/lists';
  const isQuickLogPage  = ['/dashboard', '/diary', '/discover', '/search'].some(
    (path) => location.pathname === path
  );

  // Subscribe to notifications for current user
  useEffect(() => {
    if (!currentUser?.uid) { setNotifications([]); return () => {}; }
    return subscribeToNotifications(currentUser.uid, setNotifications);
  }, [currentUser?.uid]);

  // Close notif panel on outside click
  useEffect(() => {
    const handler = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    if (notifOpen) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [notifOpen]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const handleBellClick = () => {
    setNotifOpen((o) => !o);
    if (!notifOpen && unreadCount > 0) {
      markAllNotificationsRead(currentUser.uid).catch(() => {});
    }
  };

  const handleLogout = async () => {
    setMenuOpen(false);
    await logout();
    navigate('/');
  };

  const initials = currentUser?.displayName
    ? currentUser.displayName.slice(0, 2).toUpperCase()
    : '?';

  const notifLabel = (n) => {
    if (n.type === 'follow') return `${n.fromName || 'Someone'} started following you`;
    if (n.type === 'comment') return `${n.fromName || 'Someone'} commented on your post`;
    return 'New notification';
  };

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
              <NavLink to="/lists" onClick={() => setMenuOpen(false)}>
                Lists
              </NavLink>
            </li>
            <li>
              <NavLink to="/journals" onClick={() => setMenuOpen(false)}>
                Journals
              </NavLink>
            </li>
            <li>
              <NavLink to="/stats" onClick={() => setMenuOpen(false)}>
                Stats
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

              {/* Theme toggle */}
              {onToggleTheme && (
                <button
                  type="button"
                  className="theme-toggle"
                  onClick={onToggleTheme}
                  aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                  title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
                >
                  {theme === 'dark' ? '☀' : '☾'}
                </button>
              )}

              {/* Notification bell */}
              <div className="notif-wrap" ref={notifRef}>
                <button
                  type="button"
                  className="notif-bell"
                  aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
                  onClick={handleBellClick}
                >
                  🔔
                  {unreadCount > 0 && (
                    <span className="notif-badge">{unreadCount > 9 ? '9+' : unreadCount}</span>
                  )}
                </button>

                {notifOpen && (
                  <div className="notif-panel">
                    <div className="notif-panel__head">
                      <span>Notifications</span>
                    </div>
                    {notifications.length === 0 ? (
                      <p className="notif-empty">You're all caught up!</p>
                    ) : (
                      <ul className="notif-list">
                        {notifications.slice(0, 10).map((n) => (
                          <li
                            key={n.id}
                            className={`notif-item ${n.read ? '' : 'notif-item--unread'}`}
                            onClick={() => {
                              setNotifOpen(false);
                              if (n.type === 'follow' && n.fromUid) navigate(`/profile/${n.fromUid}`);
                            }}
                          >
                            <p className="notif-item__text">{notifLabel(n)}</p>
                            <p className="notif-item__time">{timeAgo(n.createdAt)}</p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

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
