import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { AuthUser } from "../services/authApi";
import { fetchMe, login, loginWithApple, loginWithGoogle, signup } from "../services/authApi";

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (name: string, email: string, password: string) => Promise<void>;
  signInWithGoogle: (credential: string) => Promise<void>;
  signInWithApple: (idToken: string, email?: string, name?: string) => Promise<void>;
  signOut: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const STORAGE_KEY = "applens-auth-token";

function persistSession(token: string, user: AuthUser) {
  localStorage.setItem(STORAGE_KEY, token);
  localStorage.setItem("applens-auth-user", JSON.stringify(user));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const applySession = useCallback((newToken: string, newUser: AuthUser) => {
    setToken(newToken);
    setUser(newUser);
    persistSession(newToken, newUser);
  }, []);

  const signOut = useCallback(() => {
    setToken(null);
    setUser(null);
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem("applens-auth-user");
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) {
      setLoading(false);
      return;
    }

    fetchMe(stored)
      .then(({ user: me }) => {
        setToken(stored);
        setUser(me);
      })
      .catch(() => {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem("applens-auth-user");
      })
      .finally(() => setLoading(false));
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const res = await login(email, password);
      applySession(res.token, res.user);
    },
    [applySession],
  );

  const signUp = useCallback(
    async (name: string, email: string, password: string) => {
      const res = await signup(name, email, password);
      applySession(res.token, res.user);
    },
    [applySession],
  );

  const signInWithGoogleHandler = useCallback(
    async (credential: string) => {
      const res = await loginWithGoogle(credential);
      applySession(res.token, res.user);
    },
    [applySession],
  );

  const signInWithAppleHandler = useCallback(
    async (idToken: string, email?: string, name?: string) => {
      const res = await loginWithApple(idToken, email, name);
      applySession(res.token, res.user);
    },
    [applySession],
  );

  const value = useMemo(
    () => ({
      user,
      token,
      loading,
      signIn,
      signUp,
      signInWithGoogle: signInWithGoogleHandler,
      signInWithApple: signInWithAppleHandler,
      signOut,
    }),
    [user, token, loading, signIn, signUp, signInWithGoogleHandler, signInWithAppleHandler, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
