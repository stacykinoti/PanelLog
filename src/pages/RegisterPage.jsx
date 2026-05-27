import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import './AuthPage.css';

export default function RegisterPage() {
  const { register }   = useAuth();
  const navigate        = useNavigate();
  const [form, setForm] = useState({
    displayName: '',
    email:       '',
    password:    '',
    confirm:     '',
  });
  const [error, setError]     = useState('');
  const [loading, setLoading] = useState(false);

  const handleChange = (e) =>
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    // Client-side validation
    if (form.displayName.trim().length < 2) {
      return setError('Display name must be at least 2 characters.');
    }
    if (form.password.length < 8) {
      return setError('Password must be at least 8 characters.');
    }
    if (form.password !== form.confirm) {
      return setError('Passwords do not match.');
    }

    setLoading(true);
    try {
      await register(form.email, form.password, form.displayName.trim());
      // After registration, redirect to verification pending page
      navigate('/verify-email', {
        state: {
          email: form.email.trim().toLowerCase(),
          justSent: true,
        },
      });
    } catch (err) {
      if (err.code === 'auth/email-already-in-use') {
        setError('An account with this email already exists.');
      } else if (err.code === 'auth/weak-password') {
        setError('Password is too weak. Use at least 8 characters.');
      } else if (err.code === 'auth/invalid-email') {
        setError('Please enter a valid email address.');
      } else if (err.code === 'auth/too-many-requests') {
        setError('Too many requests. Please wait a minute and try again.');
      } else if (err.code === 'auth/unauthorized-continue-uri') {
        setError('Email template continue URL is not authorized in Firebase Auth settings.');
      } else if (err.code === 'auth/invalid-continue-uri') {
        setError('Email template continue URL is invalid.');
      } else if (err.code === 'auth/network-request-failed') {
        setError('Network error while sending verification email. Please try again.');
      } else {
        setError('Could not create account. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-page">
      {/* ── Left Hero Panel ── */}
      <aside className="auth-panel">
        <div className="auth-panel-logo">PanelLog</div>
        <p className="auth-panel-tagline">
          Join a community of fans logging the stories that define them —
          issue by issue.
        </p>
        <div className="auth-panel-stats">
          <div className="auth-stat">
            <strong>Free</strong>
            <span>Forever</span>
          </div>
          <div className="auth-stat">
            <strong>Real-time</strong>
            <span>Activity feed</span>
          </div>
          <div className="auth-stat">
            <strong>Private</strong>
            <span>Your data, your diary</span>
          </div>
        </div>
      </aside>

      {/* ── Right Form Area ── */}
      <main className="auth-form-area">
        <div className="auth-form-box fade-up">
          <h2>Join PanelLog</h2>
          <p className="auth-sub">Start your social comic journal — for free.</p>

          {error && <div className="alert alert-error">{error}</div>}

          <form onSubmit={handleSubmit}>
            <div className="form-group">
              <label htmlFor="displayName">Display Name</label>
              <input
                id="displayName"
                name="displayName"
                type="text"
                className="form-control"
                placeholder="e.g. PanelHead42"
                value={form.displayName}
                onChange={handleChange}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="email">Email Address</label>
              <input
                id="email"
                name="email"
                type="email"
                className="form-control"
                placeholder="you@example.com"
                value={form.email}
                onChange={handleChange}
                required
              />
            </div>

            <div className="grid-2" style={{ gap: '0.75rem' }}>
              <div className="form-group">
                <label htmlFor="password">Password</label>
                <input
                  id="password"
                  name="password"
                  type="password"
                  className="form-control"
                  placeholder="Min 8 chars"
                  value={form.password}
                  onChange={handleChange}
                  required
                />
              </div>
              <div className="form-group">
                <label htmlFor="confirm">Confirm</label>
                <input
                  id="confirm"
                  name="confirm"
                  type="password"
                  className="form-control"
                  placeholder="Repeat password"
                  value={form.confirm}
                  onChange={handleChange}
                  required
                />
              </div>
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={loading}
              style={{ width: '100%', justifyContent: 'center', marginTop: '0.5rem' }}
            >
              {loading ? 'Creating account…' : 'Create Account'}
            </button>
          </form>

          <p className="auth-footer-link">
            Already have an account?{' '}
            <Link to="/login">Sign in</Link>
          </p>
        </div>
      </main>
    </div>
  );
}
