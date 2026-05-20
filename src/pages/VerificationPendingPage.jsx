// src/pages/VerificationPendingPage.jsx
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import './AuthPage.css';

export default function VerificationPendingPage() {
  const { resendVerificationEmail, logout, currentUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const attemptedEmail = location.state?.email || currentUser?.email || '';

  const handleResendEmail = async () => {
    setError('');
    setMessage('');
    setLoading(true);
    try {
      await resendVerificationEmail();
      setMessage('Verification email sent. Please check your inbox and spam folder.');
    } catch (err) {
      if (err.code === 'auth/email-already-verified') {
        setMessage('This email is already verified. You can sign in now.');
      } else if (err.code === 'auth/too-many-requests') {
        setError('Too many requests. Please wait a minute before resending.');
      } else if (err.code === 'auth/network-request-failed') {
        setError('Network error while resending verification email.');
      } else if (err.code === 'auth/unauthorized-continue-uri') {
        setError('Continue URL is not authorized in Firebase Auth settings.');
      } else if (err.code === 'auth/invalid-continue-uri') {
        setError('Continue URL is invalid in Firebase email action settings.');
      } else if (err.code === 'auth/no-current-user') {
        setError('Your session expired. Please sign in again, then you can resend verification email.');
      } else {
        setError('Failed to resend verification email. Please try again.');
      }
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logout();
      navigate('/login');
    } catch (err) {
      console.error('Logout failed:', err);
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
            <strong>Verify</strong>
            <span>Your Email</span>
          </div>
          <div className="auth-stat">
            <strong>Secure</strong>
            <span>Account</span>
          </div>
        </div>
      </aside>

      {/* ── Right Form Area ── */}
      <main className="auth-form-area">
        <div className="auth-form-box fade-up">
          <h2>Verify Your Email</h2>
          <p className="auth-sub">
            We've sent a confirmation link to your email address.
            Click it to verify your account and unlock full access.
          </p>

          {!!attemptedEmail && (
            <p className="auth-sub" style={{ marginTop: '-0.35rem' }}>
              Sent to: <strong>{attemptedEmail}</strong>
            </p>
          )}

          {error && <div className="alert alert-error">{error}</div>}
          {message && <div className="alert alert-success">{message}</div>}

          <div style={{ marginTop: '2rem', marginBottom: '2rem' }}>
            <div style={{
              padding: '1.5rem',
              backgroundColor: '#f5f5f5',
              borderRadius: '8px',
              textAlign: 'center',
              color: '#666',
              fontSize: '0.9rem',
              lineHeight: '1.6',
            }}>
              <p>
                <strong>📧 Check your inbox and spam folder</strong>
              </p>
              <p style={{ marginTop: '0.5rem' }}>
                The confirmation email may take a few seconds to arrive.
              </p>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            onClick={handleResendEmail}
            disabled={loading}
            style={{ width: '100%', justifyContent: 'center' }}
          >
            {loading ? 'Sending…' : 'Resend Verification Email'}
          </button>

          <button
            type="button"
            className="btn"
            onClick={handleLogout}
            disabled={loading}
            style={{
              width: '100%',
              justifyContent: 'center',
              marginTop: '0.75rem',
              backgroundColor: 'transparent',
              border: '1px solid #ddd',
              color: '#333',
            }}
          >
            Back to Login
          </button>

          <p className="auth-footer-link" style={{ marginTop: '1.5rem' }}>
            Already verified?{' '}
            <button
              type="button"
              onClick={() => navigate('/login')}
              style={{
                background: 'none',
                border: 'none',
                color: '#0066cc',
                cursor: 'pointer',
                textDecoration: 'underline',
              }}
            >
              Sign in here
            </button>
          </p>
        </div>
      </main>
    </div>
  );
}
