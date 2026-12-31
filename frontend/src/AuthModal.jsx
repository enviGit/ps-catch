import { useEffect, useRef, useState } from "react";
import { X, Mail, Lock, Loader2, Gamepad2 } from "lucide-react";
import { isGoogleEnabled, supabase } from "./supabase";
import { PRIVACY_URL } from "./utils";

const MODES = {
  signIn: { title: "Welcome back", submit: "Sign In" },
  signUp: { title: "Create account", submit: "Create Account" },
  forgot: { title: "Reset password", submit: "Send reset link" },
  newPassword: { title: "Set a new password", submit: "Save password" },
};

const MIN_PASSWORD = 8;
const SITE_URL = window.location.origin + import.meta.env.BASE_URL;

const ERRORS = {
  email_not_confirmed: "Confirm your email first. The link is in your inbox.",
  email_address_not_authorized:
    "We can't send emails to this address yet, so the account can't be activated.",
  over_email_send_rate_limit:
    "Too many emails were sent. Try again in about an hour.",
};

const GoogleLogo = () => (
  <svg viewBox="0 0 48 48" className="w-5 h-5" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
    />
    <path
      fill="#4285F4"
      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
    />
    <path
      fill="#FBBC05"
      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
    />
    <path
      fill="#34A853"
      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
    />
  </svg>
);

const inputClass =
  "w-full bg-black/5 dark:bg-black/40 border border-transparent focus:border-blue-500 rounded-2xl py-3.5 pl-12 pr-4 text-slate-900 dark:text-white placeholder-slate-400 outline-none transition-colors";
const labelClass =
  "block text-xs font-bold text-slate-500 dark:text-slate-400 mb-2 uppercase tracking-widest px-1";
const linkClass =
  "text-sm font-bold text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors";

const AuthModal = ({ initialMode = "signIn", initialError = null, onClose }) => {
  const dialogRef = useRef(null);
  const [mode, setMode] = useState(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(initialError);
  const [message, setMessage] = useState(null);
  const [canResend, setCanResend] = useState(false);

  const [hasGoogle, setHasGoogle] = useState(null); // null until we know

  useEffect(() => {
    dialogRef.current.showModal();
    isGoogleEnabled().then(setHasGoogle);
  }, []);

  const switchMode = (next) => {
    setMode(next);
    setPassword("");
    setError(null);
    setMessage(null);
    setCanResend(false);
  };

  // Each action returns the message to show, or closes the window
  const actions = {
    signIn: async () => {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) throw error;
      onClose();
    },
    google: async () => {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: SITE_URL },
      });
      if (error) throw error;
    },
    signUp: async () => {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: SITE_URL },
      });
      if (error) throw error;
      // Supabase reports success for a taken address, but without identities
      if (data.user?.identities?.length === 0)
        throw new Error(
          "This email already has an account. Sign in or reset your password.",
        );
      setCanResend(true);
      return "Check your email for the link that activates your account.";
    },
    forgot: async () => {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: SITE_URL,
      });
      if (error) throw error;
      return "If this email has an account, a reset link is on its way.";
    },
    newPassword: async () => {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      onClose();
    },
    resend: async () => {
      const { error } = await supabase.auth.resend({
        type: "signup",
        email,
        options: { emailRedirectTo: SITE_URL },
      });
      if (error) throw error;
      return "We sent the link again.";
    },
  };

  const run = async (action) => {
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      setMessage((await actions[action]()) ?? null);
    } catch (err) {
      if (err.code === "email_not_confirmed") setCanResend(true);
      setError(ERRORS[err.code] ?? err.message);
    } finally {
      setLoading(false);
    }
  };

  const isNewPassword = mode === "signUp" || mode === "newPassword";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="auth-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => e.target === dialogRef.current && onClose()}
      className="m-auto w-[calc(100vw-2rem)] max-w-md max-h-[calc(100dvh-1.5rem)] overflow-y-auto rounded-[2.5rem] bg-white dark:bg-slate-900 border border-black/5 dark:border-white/10 shadow-2xl backdrop:bg-slate-950/60 backdrop:backdrop-blur-md"
    >
      <div className="p-8">
        <div className="flex justify-between items-center mb-8">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-600 rounded-2xl shadow-lg shadow-blue-600/30 text-white">
              <Gamepad2 className="w-6 h-6" />
            </div>
            <h2
              id="auth-title"
              className="text-2xl font-black text-slate-800 dark:text-white tracking-tight"
            >
              {MODES[mode].title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5 rounded-full transition-all"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {mode === "signIn" && hasGoogle && (
          <div className="mb-6">
            <button
              type="button"
              disabled={loading}
              onClick={() => run("google")}
              className="w-full flex items-center justify-center gap-3 py-3.5 rounded-2xl bg-white text-slate-800 font-bold border border-slate-300 hover:bg-slate-50 disabled:opacity-50 transition-colors"
            >
              <GoogleLogo />
              Continue with Google
            </button>
            <p className="mt-6 text-center text-xs font-bold text-slate-500 dark:text-slate-400">
              or sign in with your email
            </p>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(mode);
          }}
          className="space-y-5"
        >
          {mode !== "newPassword" && (
            <div>
              <label htmlFor="auth-email" className={labelClass}>
                Email Address
              </label>
              <div className="relative group">
                <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 group-focus-within:text-blue-500 transition-colors" />
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  required
                  className={inputClass}
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>
          )}

          {mode !== "forgot" && (
            <div>
              <label htmlFor="auth-password" className={labelClass}>
                {mode === "newPassword" ? "New password" : "Password"}
              </label>
              <div className="relative group">
                <Lock className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400 group-focus-within:text-blue-500 transition-colors" />
                <input
                  id="auth-password"
                  type="password"
                  autoComplete={
                    isNewPassword ? "new-password" : "current-password"
                  }
                  minLength={isNewPassword ? MIN_PASSWORD : undefined}
                  required
                  className={inputClass}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              {isNewPassword && (
                <p className="mt-2 px-1 text-xs text-slate-500 dark:text-slate-400">
                  At least {MIN_PASSWORD} characters.
                </p>
              )}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="text-rose-600 dark:text-rose-400 text-sm bg-rose-50 dark:bg-rose-400/10 p-4 rounded-2xl border border-rose-200 dark:border-rose-400/20"
            >
              {error}
            </div>
          )}

          {message && (
            <div
              role="status"
              className="text-emerald-700 dark:text-emerald-400 text-sm bg-emerald-50 dark:bg-emerald-400/10 p-4 rounded-2xl border border-emerald-200 dark:border-emerald-400/20"
            >
              {message}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50 text-white font-black py-4 rounded-2xl shadow-xl shadow-blue-600/20 transition-all duration-300 flex items-center justify-center gap-2 active:scale-[0.98]"
          >
            {loading ? (
              <Loader2 className="w-6 h-6 animate-spin" />
            ) : (
              MODES[mode].submit
            )}
          </button>
        </form>

        <div className="mt-8 flex flex-col items-center gap-3">
          {canResend && (
            <button
              type="button"
              disabled={loading || !email}
              onClick={() => run("resend")}
              className={linkClass}
            >
              Send the confirmation link again
            </button>
          )}
          {mode === "signIn" && (
            <>
              <button
                type="button"
                onClick={() => switchMode("forgot")}
                className={linkClass}
              >
                Forgot your password?
              </button>
              {/* With Google on, new accounts go through Google: Supabase does
                  not deliver activation emails without our own mail server */}
              {hasGoogle === false && (
                <button
                  type="button"
                  onClick={() => switchMode("signUp")}
                  className={linkClass}
                >
                  New to PSCatch? Create an account
                </button>
              )}
            </>
          )}
          {(mode === "signUp" || mode === "forgot") && (
            <button
              type="button"
              onClick={() => switchMode("signIn")}
              className={linkClass}
            >
              Already have an account? Sign in here
            </button>
          )}
          <a
            href={PRIVACY_URL}
            target="_blank"
            rel="noreferrer"
            className="text-xs text-slate-500 dark:text-slate-400 underline hover:text-blue-500"
          >
            Privacy policy
          </a>
        </div>
      </div>
    </dialog>
  );
};

export default AuthModal;
