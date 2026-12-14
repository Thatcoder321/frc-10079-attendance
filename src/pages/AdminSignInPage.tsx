import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../context/AuthContext';
import {
  formatPasswordResetWait,
  getPasswordResetCooldownRemainingMs,
  sendAdminPasswordReset,
  setupAdminPassword,
  signInDemoAdmin,
  signInWithEmail,
  signInWithGoogle,
} from '../lib/attendanceService';
import { isFirebaseConfigured } from '../lib/firebase';
import { signInQuickUnlock } from '../lib/unlockSession';

export function AdminSignInPage() {
  const { admin, unlockSession, loading } = useAuth();
  const navigate = useNavigate();

  const [authMode, setAuthMode] = useState<'signin' | 'setup'>('signin');
  const [quickUnlockOpen, setQuickUnlockOpen] = useState(false);
  const [unlockUsername, setUnlockUsername] = useState('');
  const [unlockPassword, setUnlockPassword] = useState('');
  const [showUnlockPassword, setShowUnlockPassword] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // Forgot password dialog state
  const resetDialogRef = useRef<HTMLDialogElement>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [cooldownTick, setCooldownTick] = useState(() => Date.now());
  const [resetFeedback, setResetFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const resetCooldownMs = getPasswordResetCooldownRemainingMs(resetEmail, cooldownTick);

  useEffect(() => {
    if (!resetOpen || resetCooldownMs <= 0) return;
    const id = window.setInterval(() => {
      setCooldownTick(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [resetCooldownMs, resetOpen]);

  useEffect(() => {
    if (!loading && (admin || unlockSession)) {
      navigate('/admin', { replace: true });
    }
  }, [admin, unlockSession, loading, navigate]);

  useEffect(() => {
    const dialog = resetDialogRef.current;
    if (!dialog) return;

    if (resetOpen && !dialog.open) {
      dialog.showModal();
    } else if (!resetOpen && dialog.open) {
      dialog.close();
    }
  }, [resetOpen]);

  useEffect(() => {
    const dialog = resetDialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      setResetOpen(false);
    };

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    };

    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const openResetDialog = () => {
    setResetEmail(email.trim());
    setResetFeedback(null);
    setCooldownTick(Date.now());
    setResetOpen(true);
  };

  const handlePasswordReset = async (e: FormEvent) => {
    e.preventDefault();
    setResetFeedback(null);

    const remainingMs = getPasswordResetCooldownRemainingMs(resetEmail);
    if (remainingMs > 0) {
      setCooldownTick(Date.now());
      setResetFeedback({
        type: 'error',
        message: `Please wait ${formatPasswordResetWait(remainingMs)} before requesting another password reset email.`,
      });
      return;
    }

    setResetSubmitting(true);
    try {
      await sendAdminPasswordReset(resetEmail);
      const target = resetEmail.trim();
      setCooldownTick(Date.now());
      setResetFeedback({
        type: 'success',
        message: isFirebaseConfigured
          ? `If an admin account exists for ${target}, a password reset link has been sent. Check your inbox and spam folder.`
          : `Local Demo Mode: In production, a Firebase password reset link would be sent to ${target}.`,
      });
    } catch (err: unknown) {
      setCooldownTick(Date.now());
      setResetFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to send password reset email.',
      });
    } finally {
      setResetSubmitting(false);
    }
  };

  const switchAuthMode = (mode: 'signin' | 'setup') => {
    setAuthMode(mode);
    setError('');
    setPassword('');
    setConfirmPassword('');
  };

  const handleEmailSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (authMode === 'setup') {
      if (password.length < 6) {
        setError('Password must be at least 6 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (authMode === 'setup') {
        await setupAdminPassword(email, password);
      } else {
        await signInWithEmail(email, password);
      }
      navigate('/admin', { replace: true });
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : authMode === 'setup'
            ? 'Unable to create admin password.'
            : 'Sign-in failed. Check your credentials.'
      );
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

  const handleQuickUnlockSignIn = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await signInQuickUnlock(unlockUsername, unlockPassword);
      navigate('/admin', { replace: true });
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : 'Invalid unlock username or password.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="relative min-h-screen flex flex-col items-center justify-center px-gutter-md py-gutter-xl bg-surface-canvas">
      <div className="fixed top-gutter-md right-gutter-md z-20">
        <ThemeToggle />
      </div>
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
              <h1 className="font-headline text-headline-lg text-on-surface">
                {quickUnlockOpen ? 'Quick Device Unlock' : 'Admin Sign In'}
              </h1>
              <p className="font-body text-body-md text-on-surface-variant">
                {quickUnlockOpen
                  ? 'Temporary 3-minute login to reset a student’s device name lock.'
                  : 'Authorized mentors and team leads only.'}
              </p>
            </div>
          </header>

          {quickUnlockOpen ? (
            <form onSubmit={handleQuickUnlockSignIn} className="flex flex-col gap-gutter-md">
              <div className="rounded-md bg-primary-container/60 border border-outline px-gutter-md py-2.5 flex items-start gap-gutter-xs">
                <span
                  className="material-symbols-outlined text-[18px] text-on-primary-container shrink-0 mt-0.5"
                  aria-hidden="true"
                >
                  timer
                </span>
                <p className="font-body text-body-sm text-on-primary-container">
                  Temporary 3-minute access to reset a student’s device name lock only. Auto signs out after 3 minutes and grants no access to attendance logs, codes, or settings.
                </p>
              </div>

              {!isFirebaseConfigured && (
                <p className="font-body text-body-sm text-on-surface-variant bg-surface-canvas border border-outline rounded-md px-gutter-md py-2">
                  Local Demo Mode credentials: username <code className="font-mono">unlock</code> · password <code className="font-mono">10079</code>
                </p>
              )}

              <label className="flex flex-col gap-gutter-xs w-full">
                <span className="font-label text-label-md text-on-surface">Username</span>
                <input
                  id="quick-unlock-username"
                  name="unlockUsername"
                  type="text"
                  required
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={unlockUsername}
                  onChange={(e) => setUnlockUsername(e.target.value)}
                  placeholder="Enter unlock username"
                  className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
                />
              </label>

              <div className="flex flex-col gap-gutter-xs w-full">
                <label htmlFor="quick-unlock-password" className="font-label text-label-md text-on-surface">
                  Password
                </label>
                <div className="relative flex items-center">
                  <input
                    id="quick-unlock-password"
                    name="unlockPassword"
                    type={showUnlockPassword ? 'text' : 'password'}
                    required
                    autoComplete="off"
                    value={unlockPassword}
                    onChange={(e) => setUnlockPassword(e.target.value)}
                    placeholder="Enter unlock password"
                    className="w-full pl-gutter-md pr-11 py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
                  />
                  <button
                    type="button"
                    aria-pressed={showUnlockPassword}
                    aria-label={showUnlockPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowUnlockPassword((prev) => !prev)}
                    className="absolute right-2 w-8 h-8 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition-colors duration-state-change"
                  >
                    <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                      {showUnlockPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
              </div>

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
                className="w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-lg py-3 rounded-full bg-primary text-on-primary hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 transition-colors duration-state-change ease-state-change mt-1 disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  lock_open
                </span>
                <span className="font-label text-label-lg">
                  {submitting ? 'Verifying...' : 'Open Device Unlock (3 min)'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setQuickUnlockOpen(false);
                  setError('');
                  setUnlockPassword('');
                }}
                className="w-full inline-flex items-center justify-center py-2 text-on-primary-container hover:underline underline-offset-4 font-label text-label-md"
              >
                ← Back to Full Admin Sign In
              </button>
            </form>
          ) : (
            <>
              <div
                role="tablist"
                aria-label="Admin authentication mode"
                className="grid grid-cols-2 p-1 rounded-full bg-surface-canvas border border-outline"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === 'signin'}
                  onClick={() => switchAuthMode('signin')}
                  className={`py-2 px-gutter-md rounded-full font-label text-label-md transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    authMode === 'signin'
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === 'setup'}
                  onClick={() => switchAuthMode('setup')}
                  className={`py-2 px-gutter-md rounded-full font-label text-label-md transition-colors duration-state-change focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    authMode === 'setup'
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  First-Time Setup
                </button>
              </div>

              <form onSubmit={handleEmailSignIn} className="flex flex-col gap-gutter-md">
                {authMode === 'setup' && (
                  <div className="rounded-md bg-primary-container/60 border border-outline px-gutter-md py-2.5 flex items-start gap-gutter-xs">
                    <span
                      className="material-symbols-outlined text-[18px] text-on-primary-container shrink-0 mt-0.5"
                      aria-hidden="true"
                    >
                      key
                    </span>
                    <p className="font-body text-body-sm text-on-primary-container">
                      Pre-approved admins can create their password here without waiting for a reset email.
                    </p>
                  </div>
                )}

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

                <div className="flex flex-col gap-gutter-xs w-full">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <label htmlFor="admin-password" className="font-label text-label-md text-on-surface">
                      {authMode === 'setup' ? 'Create Password' : 'Password'}
                    </label>
                    {authMode === 'signin' && (
                      <button
                        type="button"
                        onClick={openResetDialog}
                        className="text-on-primary-container hover:underline underline-offset-4 font-label text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <input
                      id="admin-password"
                      name="password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={authMode === 'setup' ? 6 : undefined}
                      autoComplete={authMode === 'setup' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={authMode === 'setup' ? 'At least 6 characters' : 'Enter your password'}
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
                </div>

                {authMode === 'setup' && (
                  <label className="flex flex-col gap-gutter-xs w-full">
                    <span className="font-label text-label-md text-on-surface">Confirm Password</span>
                    <input
                      id="admin-confirm-password"
                      name="confirmPassword"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
                    />
                  </label>
                )}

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
                    {submitting
                      ? authMode === 'setup'
                        ? 'Creating Password...'
                        : 'Signing In...'
                      : authMode === 'setup'
                        ? 'Create Admin Password'
                        : 'Sign In'}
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

              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setQuickUnlockOpen(true);
                  setError('');
                }}
                className="w-full inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-2.5 rounded-full bg-surface-canvas text-on-surface border border-outline hover:border-outline-strong hover:bg-surface-hover font-label text-label-sm transition-colors duration-state-change disabled:opacity-60"
              >
                <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                  lock_open
                </span>
                <span>Quick Device Unlock (3-min lock reset only)</span>
              </button>
            </>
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

      {/* Password Reset Modal Dialog */}
      <dialog
        ref={resetDialogRef}
        aria-labelledby="reset-password-title"
        className="m-auto w-[min(92vw,420px)] rounded-lg bg-surface text-on-surface border border-outline p-0 overflow-hidden"
      >
        <form onSubmit={handlePasswordReset} className="p-gutter-lg flex flex-col gap-gutter-md">
          <header className="flex items-start justify-between gap-gutter-md">
            <div className="flex flex-col gap-gutter-xs">
              <h2 id="reset-password-title" className="font-title text-title-lg text-on-surface">
                Reset Admin Password
              </h2>
              <p className="font-body text-body-sm text-on-surface-variant">
                Enter your registered admin email to receive a password reset link (limited to once every 5 minutes).
              </p>
            </div>
            <button
              type="button"
              aria-label="Close password reset dialog"
              onClick={() => resetDialogRef.current?.close()}
              className="w-8 h-8 rounded-full inline-flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-hover shrink-0"
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                close
              </span>
            </button>
          </header>

          <label className="flex flex-col gap-gutter-xs w-full">
            <span className="font-label text-label-md text-on-surface">Admin Email</span>
            <input
              id="reset-admin-email"
              name="resetEmail"
              type="email"
              required
              autoFocus
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              value={resetEmail}
              onChange={(e) => setResetEmail(e.target.value)}
              placeholder="mentor@nsd.org"
              className="w-full px-gutter-md py-3 rounded bg-surface border border-outline hover:border-outline-strong text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none transition-colors duration-state-change"
            />
          </label>

          {resetCooldownMs > 0 && (
            <div className="rounded-md bg-surface-canvas border border-outline px-gutter-md py-2.5 flex items-center gap-gutter-xs text-on-surface-variant">
              <span className="material-symbols-outlined text-[18px] shrink-0" aria-hidden="true">
                schedule
              </span>
              <p className="font-body text-body-sm">
                Cooldown active. Next reset email available in{' '}
                <span className="font-mono text-mono-sm tabular-nums text-on-surface">
                  {formatPasswordResetWait(resetCooldownMs)}
                </span>
                .
              </p>
            </div>
          )}

          {resetFeedback && (
            <div
              role={resetFeedback.type === 'error' ? 'alert' : 'status'}
              className={`rounded-md px-gutter-md py-3 border flex items-start gap-gutter-sm ${
                resetFeedback.type === 'success'
                  ? 'bg-primary-container border-primary/30 text-on-primary-container'
                  : 'bg-surface-canvas border-outline-strong text-on-surface'
              }`}
            >
              <span className="material-symbols-outlined text-[20px] shrink-0 mt-0.5" aria-hidden="true">
                {resetFeedback.type === 'success' ? 'mark_email_read' : 'error'}
              </span>
              <span className="font-body text-body-sm">{resetFeedback.message}</span>
            </div>
          )}

          <footer className="flex items-center justify-end gap-gutter-sm pt-gutter-xs">
            <button
              type="button"
              onClick={() => resetDialogRef.current?.close()}
              className="px-gutter-md py-2.5 rounded-full bg-surface text-on-surface border border-outline-strong hover:bg-surface-hover font-label text-label-md transition-colors duration-state-change"
            >
              {resetFeedback?.type === 'success' ? 'Done' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={resetSubmitting || resetCooldownMs > 0}
              className="px-gutter-lg py-2.5 rounded-full bg-primary text-on-primary hover:bg-primary-hover font-label text-label-md transition-colors duration-state-change disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {resetSubmitting
                ? 'Sending...'
                : resetCooldownMs > 0
                  ? `Wait ${formatPasswordResetWait(resetCooldownMs)}`
                  : 'Send Reset Link'}
            </button>
          </footer>
        </form>
      </dialog>
    </main>
  );
}
