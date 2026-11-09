
import React, { useState } from 'react';
import { supabase } from './supabaseClient';
import './Auth.css';

function Auth({ initialMode = 'login', onPasswordResetComplete }) {
  const [mode, setMode] = useState(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  function changeMode(nextMode) {
    setMode(nextMode);
    setMessage('');
    setError('');
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
  }

  async function handleSubmit(event) {
    event.preventDefault();

    if (loading) return;

    setLoading(true);
    setMessage('');
    setError('');

    try {
      const cleanEmail = email.trim().toLowerCase();

      // REGISTER
      if (mode === 'register') {
        const cleanName = name.trim();

        if (!cleanName) {
          throw new Error('Please enter your full name.');
        }

        if (password.length < 6) {
          throw new Error('Your password must contain at least 6 characters.');
        }

        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: { display_name: cleanName }
          }
        });

        if (error) throw error;

        if (
          data.user &&
          Array.isArray(data.user.identities) &&
          data.user.identities.length === 0
        ) {
          setMode('login');
          setPassword('');
          setError(
            'An account with this email may already exist. Please log in or reset your password.'
          );
          return;
        }

        if (data.session) {
          setMessage('Your account has been created. Welcome to PactChain!');
        } else {
          setMessage(
            'Registration successful. Check your email for a confirmation link before logging in.'
          );
          setMode('login');
          setPassword('');
        }
      }

      // LOGIN
      else if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password
        });

        if (error) throw error;
      }

      // SEND PASSWORD RESET EMAIL
      else if (mode === 'forgot') {
        if (!cleanEmail) {
          throw new Error('Please enter your account email address.');
        }

        const { error } = await supabase.auth.resetPasswordForEmail(
          cleanEmail,
          {
            redirectTo: window.location.origin
          }
        );

        if (error) throw error;

        setMessage(
          'If an account exists for this email, a password-reset link will be sent. Please check your inbox and spam folder.'
        );
        setPassword('');
      }

      // SAVE NEW PASSWORD
      else if (mode === 'reset') {
        if (password.length < 6) {
          throw new Error('Your new password must contain at least 6 characters.');
        }

        if (password !== confirmPassword) {
          throw new Error('Your passwords do not match.');
        }

        const { error } = await supabase.auth.updateUser({
          password
        });

        if (error) throw error;

        setPassword('');
        setConfirmPassword('');
        setShowPassword(false);

        // End the recovery session so the user can log in
        // with the new password.
        const { error: signOutError } = await supabase.auth.signOut();

        if (signOutError) throw signOutError;

        if (onPasswordResetComplete) {
          onPasswordResetComplete();
        } else {
          setMode('login');
        }

        setMessage('Your password has been updated. You can now log in.');
      }
    } catch (err) {
      console.error('Authentication error:', err);
      setError(err.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  const isPasswordMode = mode === 'login' || mode === 'register' || mode === 'reset';

  return (
    <main className="pact-auth-page">
      <section className="pact-auth-card">
        <div className="pact-auth-brand">PactChain</div>

        <p className="pact-auth-tagline">
          Work together. Pay securely.
        </p>

        {mode !== 'forgot' && mode !== 'reset' && (
          <div className="pact-auth-tabs">
            <button
              type="button"
              className={mode === 'login' ? 'active' : ''}
              onClick={() => changeMode('login')}
              disabled={loading}
            >
              Log in
            </button>

            <button
              type="button"
              className={mode === 'register' ? 'active' : ''}
              onClick={() => changeMode('register')}
              disabled={loading}
            >
              Create account
            </button>
          </div>
        )}

        <h2>
          {mode === 'login' && 'Welcome back'}
          {mode === 'register' && 'Join PactChain'}
          {mode === 'forgot' && 'Forgot your password?'}
          {mode === 'reset' && 'Create a new password'}
        </h2>

        <p className="pact-auth-description">
          {mode === 'login' &&
            'Log in to manage your services and escrow agreements.'}
          {mode === 'register' &&
            'Create an account to offer services or hire professionals.'}
          {mode === 'forgot' &&
            'Enter your registered email address and we will send you a password-reset link.'}
          {mode === 'reset' &&
            'Choose a new password for your PactChain account.'}
        </p>

        <form onSubmit={handleSubmit}>
          {mode === 'register' && (
            <label>
              Full name
              <input
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Enter your name"
                autoComplete="name"
                required
                disabled={loading}
              />
            </label>
          )}

          {(mode === 'login' || mode === 'register' || mode === 'forgot') && (
            <label>
              Email address
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                required
                disabled={loading}
              />
            </label>
          )}

          {isPasswordMode && mode !== 'forgot' && (
            <label className="password-label">
              {mode === 'reset' ? 'New password' : 'Password'}

              <div className="password-input-wrapper">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={
                    mode === 'reset'
                      ? 'Enter your new password'
                      : 'At least 6 characters'
                  }
                  autoComplete={
                    mode === 'login'
                      ? 'current-password'
                      : 'new-password'
                  }
                  minLength={6}
                  required
                  disabled={loading}
                />

                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPassword((previous) => !previous)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  disabled={loading}
                >
                  {showPassword ? (
                    <>
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8" />
                        <path d="M9.9 5.2A10.8 10.8 0 0112 5c5.5 0 9 7 9 7a14.5 14.5 0 01-3.1 3.8M6.2 6.2C3.9 7.8 2 12 2 12s3.5 7 10 7a10 10 0 004-.8" />
                      </svg>
                      Hide
                    </>
                  ) : (
                    <>
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                      Show
                    </>
                  )}
                </button>
              </div>
            </label>
          )}

          {mode === 'reset' && (
            <label className="password-label">
              Confirm new password

              <div className="password-input-wrapper">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  placeholder="Enter your new password again"
                  autoComplete="new-password"
                  minLength={6}
                  required
                  disabled={loading}
                />
              </div>
            </label>
          )}

          {error && (
            <div className="pact-auth-error" role="alert">
              {error}
            </div>
          )}

          {message && (
            <div className="pact-auth-message" role="status">
              {message}
            </div>
          )}

          <button
            className="pact-auth-submit"
            type="submit"
            disabled={loading}
          >
            {loading
              ? 'Please wait...'
              : mode === 'login'
                ? 'Log in'
                : mode === 'register'
                  ? 'Create account'
                  : mode === 'forgot'
                    ? 'Send reset link'
                    : 'Update password'}
          </button>
        </form>

        {mode === 'login' && (
          <p className="pact-auth-forgot">
            <button
              type="button"
              onClick={() => changeMode('forgot')}
            >
              Forgot password?
            </button>
          </p>
        )}

        {(mode === 'forgot' || mode === 'reset') && (
          <p className="pact-auth-switch">
            Remember your password?{' '}
            <button
              type="button"
              onClick={() => changeMode('login')}
            >
              Log in
            </button>
          </p>
        )}

        {(mode === 'login' || mode === 'register') && (
          <p className="pact-auth-switch">
            {mode === 'login'
              ? "Don't have an account? "
              : 'Already have an account? '}

            <button
              type="button"
              onClick={() =>
                changeMode(mode === 'login' ? 'register' : 'login')
              }
            >
              {mode === 'login' ? 'Sign up' : 'Log in'}
            </button>
          </p>
        )}

        <p className="pact-auth-footer">
          Secure agreements powered by blockchain.
        </p>
      </section>
    </main>
  );
}

export default Auth;
