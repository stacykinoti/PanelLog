import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import './AuthPage.css';

export default function LoginPage() {
  const { login }      = useAuth();
  const navigate        = useNavigate();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError]       = useState('');
  const [loading, setLoading]   = useState(false);

  const handleChange = (e) =>
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await login(form.email, form.password);
      navigate('/dashboard');
    } catch (err) {
      // Translate Firebase errors into human-readable messages
      if (err.code === 'auth/email-not-verified') {
        navigate('/verify-email', {
          state: {
            email: form.email.trim().toLowerCase(),
            needsVerification: true,
          },
        });
      } else if (err.code === 'auth/invalid-credential' || err.code === 'auth/wrong-password') {
        setError('Incorrect email or password. Please try again.');
      } else if (err.code === 'auth/user-not-found') {
        setError('No account found with this email.');
      } else if (err.code === 'auth/too-many-requests') {
        setError('Too many attempts. Please wait a moment and try again.');
      } else if (err.code === 'auth/network-request-failed') {
        setError('Network error. Please check your internet connection and try again.');
      } else {
        setError('Login failed. Please check your connection and try again.');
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
          Your social journal for every issue, arc, and panel that moved you.
        </p>
        <div className="auth-panel-stats">
          <div className="auth-stat">
            <strong>📚</strong>
            <span>Track every issue</span>
          </div>
          <div className="auth-stat">
            <strong>💬</strong>
            <span>Share your reviews</span>
          </div>
          <div className="auth-stat">
            <strong>🔍</strong>
            <span>Discover new reads</span>
          </div>
        </div>
      </aside>

      {/* ── Right Form Area ── */}
      <main className="auth-form-area">
        <div className="auth-form-box fade-up">
          <h2>Welcome Back</h2>
          <p className="auth-sub">Sign in to your reading journal.</p>

          {error && <div className="alert alert-error">{error}</div>}

          <form onSubmit={handleSubmit}>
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

            <div className="form-group">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                name="password"
                type="password"
                className="form-control"
                placeholder="••••••••"
                value={form.password}
                onChange={handleChange}
                required
              />
              <p style={{
                marginTop: '0.5rem',
                fontSize: '0.85rem',
                textAlign: 'right',
              }}>
                <Link
                  to="/forgot-password"
                  style={{
                    textDecoration: 'none',
                  }}
                >
                  Forgot password?
                </Link>
              </p>
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={loading}
              style={{ width: '100%', justifyContent: 'center', marginTop: '0.5rem' }}
            >
              {loading ? 'Signing in…' : 'Sign In'}
            </button>
          </form>

          <p className="auth-footer-link">
            New to PanelLog?{' '}
            <Link to="/register">Create a free account</Link>
          </p>
        </div>
      </main>
    </div>
  );
}
