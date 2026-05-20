import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import './AuthPage.css';

export default function ForgotPasswordPage() {
  const { sendPasswordReset } = useAuth();
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');

    if (!email.trim()) {
      setError('Please enter your email address.');
      return;
    }

    setLoading(true);
    try {
      await sendPasswordReset(email);
      setSubmitted(true);
      setMessage('Password reset email sent! Check your inbox for instructions.');
    } catch (err) {
      if (err.code === 'auth/invalid-email') {
        setError('Please enter a valid email address.');
      } else if (err.code === 'auth/too-many-requests') {
        setError('Too many requests. Please wait a minute and try again.');
      } else if (err.code === 'auth/network-request-failed') {
        setError('Network error while sending reset email. Please try again.');
      } else if (err.code === 'auth/unauthorized-continue-uri') {
        setError('Password reset continue URL is not authorized in Firebase Auth settings.');
      } else if (err.code === 'auth/invalid-continue-uri') {
        setError('Password reset continue URL is invalid.');
      } else {
        setSubmitted(true);
        setMessage('If an account exists with that email, you will receive a password reset link.');
      }
      console.error(err);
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
            <strong>Reset</strong>
            <span>Password</span>
          </div>
          <div className="auth-stat">
            <strong>Secure</strong>
            <span>Access</span>
          </div>
        </div>
      </aside>

      {/* ── Right Form Area ── */}
      <main className="auth-form-area">
        <div className="auth-form-box fade-up">
          <h2>Reset Password</h2>
          <p className="auth-sub">
            Enter your email and we'll send you a link to reset your password.
          </p>

          {error && <div className="alert alert-error">{error}</div>}
          {message && <div className="alert alert-success">{message}</div>}

          {!submitted ? (
            <form onSubmit={handleSubmit}>
              <div className="form-group">
                <label htmlFor="email">Email Address</label>
                <input
                  id="email"
                  type="email"
                  className="form-control"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  disabled={loading}
                />
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                disabled={loading}
                style={{ width: '100%', justifyContent: 'center', marginTop: '0.5rem' }}
              >
                {loading ? 'Sending…' : 'Send Reset Link'}
              </button>
            </form>
          ) : (
            <div style={{
              padding: '1.5rem',
              backgroundColor: '#f5f5f5',
              borderRadius: '8px',
              textAlign: 'center',
              color: '#666',
              marginTop: '1rem',
            }}>
              <p style={{ fontSize: '0.95rem', lineHeight: '1.6' }}>
                Please check your email (including spam folder) for the password reset link.
                The link expires in 1 hour.
              </p>
            </div>
          )}

          <p className="auth-footer-link" style={{ marginTop: '1.5rem' }}>
            Remember your password?{' '}
            <Link to="/login">Sign in instead</Link>
          </p>

          <p className="auth-footer-link">
            Don't have an account?{' '}
            <Link to="/register">Create one here</Link>
          </p>
        </div>
      </main>
    </div>
  );
}
