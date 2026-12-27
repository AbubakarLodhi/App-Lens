import { GoogleLogin, type CredentialResponse } from "@react-oauth/google";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "").trim();
const APPLE_CLIENT_ID = (import.meta.env.VITE_APPLE_CLIENT_ID ?? "").trim();
const GOOGLE_CLIENT_ID_VALID = GOOGLE_CLIENT_ID.endsWith(".apps.googleusercontent.com");

function GoogleMark() {
  return (
    <svg className="google-mark" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

function buildDevGoogleCredential(email: string) {
  return (
    btoa(JSON.stringify({ alg: "none" })) +
    "." +
    btoa(JSON.stringify({ sub: `google_${Date.now()}`, email })) +
    ".dev"
  );
}

interface SocialAuthProps {
  mode: "login" | "signup";
}

export default function SocialAuth({ mode }: SocialAuthProps) {
  const { signInWithGoogle, signInWithApple } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleGoogleSuccess = async (response: CredentialResponse) => {
    if (!response.credential) return;
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle(response.credential);
      navigate("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleDevSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      const email = prompt("Google Sign In (dev mode)\nEnter your Gmail address:");
      if (!email?.includes("@")) {
        setLoading(false);
        return;
      }
      await signInWithGoogle(buildDevGoogleCredential(email.trim()));
      navigate("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Google sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  const handleAppleSignIn = async () => {
    setError(null);
    setLoading(true);

    try {
      if (APPLE_CLIENT_ID && window.AppleID) {
        const data = await window.AppleID.auth.signIn();
        const idToken = data.authorization.id_token;
        const email = data.user?.email;
        const name = data.user?.name
          ? `${data.user.name.firstName ?? ""} ${data.user.name.lastName ?? ""}`.trim()
          : undefined;
        await signInWithApple(idToken, email, name);
        navigate("/");
      } else {
        const email = prompt("Apple Sign In (dev mode)\nEnter your email:");
        if (!email) {
          setLoading(false);
          return;
        }
        const fakeToken =
          btoa(JSON.stringify({ alg: "none" })) +
          "." +
          btoa(JSON.stringify({ sub: `apple_${Date.now()}`, email })) +
          ".dev";
        await signInWithApple(fakeToken, email, email.split("@")[0]);
        navigate("/");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Apple sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  const googleLabel = mode === "login" ? "Sign in with Google" : "Sign up with Google";

  return (
    <div className="social-auth">
      {error && <div className="auth-error">{error}</div>}

      <div className="social-buttons">
        {GOOGLE_CLIENT_ID_VALID ? (
          <div className="google-btn-wrap" aria-busy={loading}>
            <GoogleLogin
              onSuccess={handleGoogleSuccess}
              onError={() => setError("Google sign-in was cancelled or failed.")}
              theme="outline"
              size="large"
              width="356"
              text={mode === "login" ? "signin_with" : "signup_with"}
              shape="rectangular"
              logo_alignment="left"
            />
          </div>
        ) : (
          <button
            type="button"
            className="social-btn google"
            disabled={loading}
            onClick={handleGoogleDevSignIn}
          >
            <GoogleMark />
            {loading ? "Signing in..." : googleLabel}
          </button>
        )}

        <button
          type="button"
          className="social-btn apple"
          disabled={loading}
          onClick={handleAppleSignIn}
        >
          <span className="social-icon" />
          {mode === "login" ? "Sign in with Apple" : "Sign up with Apple"}
        </button>
      </div>

      {!GOOGLE_CLIENT_ID_VALID && (
        <p className="auth-hint">
          {GOOGLE_CLIENT_ID.includes("@")
            ? "VITE_GOOGLE_CLIENT_ID in .env is set to an email. Replace it with your Google Cloud OAuth Client ID (ends with .apps.googleusercontent.com), then restart npm run dev."
            : "Google button works in local/dev mode. For the real Google popup, set VITE_GOOGLE_CLIENT_ID in .env to your OAuth Client ID and restart the app."}
        </p>
      )}
    </div>
  );
}
