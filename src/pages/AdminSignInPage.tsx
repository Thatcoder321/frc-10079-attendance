import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  signInDemoAdmin,
  signInWithEmail,
  signInWithGoogle,
} from '../lib/attendanceService';
import { isFirebaseConfigured } from '../lib/firebase';

export function AdminSignInPage() {
  const { admin, loading } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!loading && admin) {
      navigate('/admin', { replace: true });
    }
  }, [admin, loading, navigate]);

  const handleEmailSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await signInWithEmail(email, password);
      navigate('/admin', { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Sign-in failed. Check your credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setSubmitting(true);
    try {
      await signInWithGoogle();
      navigate('/admin', { replace: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoSignIn = async () => {
    setError('');
    setSubmitting(true);
    try {
      await signInDemoAdmin();
      navigate('/admin', { replace: true });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-gutter-md py-gutter-xl bg-surface-canvas">
      <div className="w-full max-w-md flex flex-col items-center gap-gutter-lg">
        {/* Centered Authentication Card */}
        <article className="w-full bg-surface border border-outline rounded-lg p-gutter-lg sm:p-gutter-xl flex flex-col gap-gutter-lg">
          <header className="flex flex-col items-center text-center gap-gutter-sm">
            <img
              src="/logo.svg"
              alt="FRC Team 10079 Logo"
              className="w-14 h-14 rounded-md object-contain border border-outline bg-surface"
            />
            <div className="flex flex-col gap-gutter-xs">
              <h1 className="font-headline text-headline-lg text-on-surface">Admin Sign In</h1>
              <p className="font-body text-body-md text-on-surface-variant">
                Authorized mentors and team leads only.
              </p>
            </div>
          </header>

          <form onSubmit={handleEmailSignIn} className="flex flex-col gap-gutter-md">
            <label className="flex flex-col gap-gutter-xs w-full">
              <span className="font-label text-label-md text-on-surface">Email</span>
              <input
                id="admin-email"
                name="email"
                type="email"
                required
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="mentor@team10079.org"
                className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs w-full">
              <span className="font-label text-label-md text-on-surface">Password</span>
              <div className="relative flex items-center">
                <input
                  id="admin-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full pl-gutter-md pr-11 py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
                />
                <button
                  type="button"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-2 w-8 h-8 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors duration-state-change"
                >
                  <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                    {showPassword ? 'visibility_off' : 'visibility'}
                  </span>
                </button>
              </div>
            </label>

            {error && (
              <div
                role="alert"
                className="rounded-md bg-surface-canvas border border-outline-strong px-gutter-md py-2.5 flex items-start gap-gutter-xs"
              >
                <span className="material-symbols-outlined text-[18px] text-on-surface shrink-0 mt-0.5" aria-hidden="true">
                  error
                </span>
                <span className="font-body text-body-sm text-on-surface">{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-3 rounded-full bg-primary text-on-primary hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change ease-state-change mt-1 disabled:opacity-60"
            >
              <span className="font-label text-label-lg">
                {submitting ? 'Signing In...' : 'Sign In'}
              </span>
            </button>
          </form>

          {/* Thin Divider */}
          <div className="flex items-center gap-gutter-md" role="separator">
            <div className="flex-1 h-px bg-outline" />
            <span className="font-body text-body-sm text-on-surface-variant">or</span>
            <div className="flex-1 h-px bg-outline" />
          </div>

          {/* Continue with Google (strict monochrome/blue palette) */}
          <button
            type="button"
            disabled={submitting}
            onClick={handleGoogleSignIn}
            className="w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-3 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change ease-state-change disabled:opacity-60"
          >
            <svg className="w-4 h-4 shrink-0 text-on-surface" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M21.8 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.5c-.2 1.2-1 2.3-2 3v2.5h3.3c1.9-1.8 3-4.4 3-7.3z" />
              <path d="M12 22c2.7 0 5-.9 6.7-2.5l-3.3-2.5c-.9.6-2.1 1-3.4 1-2.6 0-4.9-1.8-5.7-4.2H2.9v2.6C4.6 19.8 8 22 12 22z" />
              <path d="M6.3 13.8c-.2-.6-.3-1.2-.3-1.8s.1-1.2.3-1.8V7.6H2.9C2.3 8.9 2 10.4 2 12s.3 3.1.9 4.4l3.4-2.6z" />
              <path d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9C17 3 14.7 2 12 2 8 2 4.6 4.2 2.9 7.6l3.4 2.6C7.1 7.8 9.4 6 12 6z" />
            </svg>
            <span className="font-label text-label-lg">Continue with Google</span>
          </button>

          {!isFirebaseConfigured && (
            <button
              type="button"
              disabled={submitting}
              onClick={handleDemoSignIn}
              className="w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2.5 rounded-full bg-primary-container text-on-primary-container hover:opacity-90 font-label text-label-md transition-opacity duration-state-change"
            >
              <span>Enter Demo Admin Console</span>
            </button>
          )}
        </article>

        {/* Footer Link + Quiet Note */}
        <footer className="flex flex-col items-center text-center gap-gutter-sm">
          <Link
            to="/"
            className="inline-flex items-center gap-gutter-xs text-on-primary-container hover:underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm px-gutter-xs py-1"
          >
            <span className="font-label text-label-md">← Back to Member Check-In</span>
          </Link>
          <p className="font-body text-body-sm text-on-surface-variant">
            Access is restricted to registered team admins.
          </p>
        </footer>
      </div>
    </main>
  );
}
