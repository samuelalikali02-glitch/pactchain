
import React, { useEffect, useState } from 'react';
import { supabase } from './supabaseClient';
import Auth from './Auth';
import App from './App';

function AuthGate() {
  const [session, setSession] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [logoutLoading, setLogoutLoading] = useState(false);
  const [authError, setAuthError] = useState('');

  useEffect(() => {
    let mounted = true;

    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (!mounted) return;

      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecovery(true);
      }

      setSession(newSession);
      setAuthError('');
    });

    async function loadSession() {
      try {
        const { data, error } = await supabase.auth.getSession();

        if (error) throw error;

        if (mounted) {
          setSession(data.session);
        }
      } catch (error) {
        console.error('Session loading failed:', error);

        if (mounted) {
          setAuthError(
            error.message || 'Unable to check your login session.'
          );
        }
      } finally {
        if (mounted) {
          setCheckingSession(false);
        }
      }
    }

    loadSession();

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  async function handleLogout() {
    try {
      setLogoutLoading(true);
      setAuthError('');

      const { error } = await supabase.auth.signOut();

      if (error) throw error;

      setSession(null);
    } catch (error) {
      console.error('Logout failed:', error);

      setAuthError(error.message || 'Unable to log out.');
    } finally {
      setLogoutLoading(false);
    }
  }

  function handlePasswordResetComplete() {
    setPasswordRecovery(false);
    setSession(null);
  }

  if (checkingSession) {
    return (
      <div className="auth-loading-screen">
        <div className="auth-loading-card">
          <h2>PactChain</h2>
          <p>Checking your account...</p>
        </div>
      </div>
    );
  }

  if (passwordRecovery) {
    return (
      <Auth
        key="password-recovery"
        initialMode="reset"
        onPasswordResetComplete={handlePasswordResetComplete}
      />
    );
  }

  if (!session) {
    return (
      <>
        {authError && (
          <div className="auth-gate-error">{authError}</div>
        )}
        <Auth key="normal-auth" />
      </>
    );
  }

  return (
    <>
      <div className="account-session-bar">
        <div className="account-session-info">
          <span className="account-session-dot" />
          <span>
            Signed in as{' '}
            <strong>{session.user.email || 'PactChain user'}</strong>
          </span>
        </div>

        <button
          type="button"
          onClick={handleLogout}
          disabled={logoutLoading}
        >
          {logoutLoading ? 'Logging out...' : 'Log out'}
        </button>
      </div>

      {authError && (
        <div className="auth-gate-error">{authError}</div>
      )}

      <App />
    </>
  );
}

export default AuthGate;
