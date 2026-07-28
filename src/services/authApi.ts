import { apiUrl } from "./apiBase";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  provider: "email" | "google" | "apple";
  avatar: string | null;
  createdAt: string;
  lastLoginAt: string | null;
}

interface AuthResponse {
  token: string;
  user: AuthUser;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(`/api/auth${path}`), {
    headers: { "Content-Type": "application/json", ...options?.headers },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || "Request failed");
  }
  return data as T;
}

export function signup(name: string, email: string, password: string) {
  return request<AuthResponse>("/signup", {
    method: "POST",
    body: JSON.stringify({ name, email, password }),
  });
}

export function login(email: string, password: string) {
  return request<AuthResponse>("/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function loginWithGoogle(credential: string) {
  return request<AuthResponse>("/google", {
    method: "POST",
    body: JSON.stringify({ credential }),
  });
}

export function loginWithApple(idToken: string, email?: string, name?: string) {
  return request<AuthResponse>("/apple", {
    method: "POST",
    body: JSON.stringify({ idToken, email, name }),
  });
}

export function fetchMe(token: string) {
  return request<{ user: AuthUser }>("/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
}
