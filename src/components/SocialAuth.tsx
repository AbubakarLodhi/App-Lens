import { GoogleLogin, type CredentialResponse } from "@react-oauth/google";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "").trim();
const APPLE_CLIENT_ID = (import.meta.env.VITE_APPLE_CLIENT_ID ?? "").trim();
const GOOGLE_CLIENT_ID_VALID = GOOGLE_CLIENT_ID.endsWith(".apps.googleusercontent.com");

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

  return (
    <div className="social-auth">
      {error && <div className="auth-error">{error}</div>}

      {!GOOGLE_CLIENT_ID_VALID && (
        <p className="auth-hint">
          {GOOGLE_CLIENT_ID.includes("@")
            ? "Your .env has an email, not a Client ID. Use the value from Google Cloud Console (ends with .apps.googleusercontent.com)."
            : "Dev mode: click Google and enter your Gmail. For real OAuth, set VITE_GOOGLE_CLIENT_ID in .env (not .env.example) and restart npm run dev."}
        </p>
      )}

      <div className="social-buttons">
        {GOOGLE_CLIENT_ID_VALID ? (
          <div className="google-btn-wrap">
            <GoogleLogin
              onSuccess={handleGoogleSuccess}
              onError={() => setError("Google sign-in was cancelled or failed.")}
              theme="outline"
              size="large"
              width="100%"
              text={mode === "login" ? "signin_with" : "signup_with"}
            />
          </div>
        ) : (
          <button
            type="button"
            className="social-btn google"
            disabled={loading}
            onClick={handleGoogleDevSignIn}
          >
            <span className="social-icon">G</span>
            {mode === "login" ? "Sign in with Google" : "Sign up with Google"}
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
    </div>
  );
}
