import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { OnboardingPrefs, SavedVehicle, User, UserRole } from "@/types/auth";
import { apiRequest } from "@/lib/api";

interface AuthState {
  token: string | null;
  user: User | null;
  vehicles: SavedVehicle[];
  prefs: OnboardingPrefs;
}

interface AuthContextValue extends AuthState {
  isAuthenticated: boolean;
  role: UserRole;
  login: (email: string, password: string) => Promise<User>;
  signup: (data: { firstName: string; lastName: string; email: string; password: string; phone?: string }) => Promise<User>;
  loginWithToken: (token: string) => Promise<User>;
  logout: () => void;
  completeOnboarding: (prefs: OnboardingPrefs, primaryVehicle?: Omit<SavedVehicle, "id">) => void;
  addVehicle: (v: Omit<SavedVehicle, "id">) => SavedVehicle;
  removeVehicle: (id: string) => void;
  updatePrefs: (p: Partial<OnboardingPrefs>) => void;
}

interface BackendUser {
  id: string | number;
  email: string;
  first_name?: string;
  last_name?: string;
  firstName?: string;
  lastName?: string;
  role?: UserRole;
  phone?: string;
}

interface AuthResponse {
  token: string;
  user: BackendUser;
}

const STORAGE_KEY = "simplytires.auth.v1";

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function normalizeUser(user: BackendUser | User | null): User | null {
  if (!user) return null;

  const firstName = (user as BackendUser).first_name ?? user.firstName ?? "Driver";
  const lastName = (user as BackendUser).last_name ?? user.lastName ?? "Account";
  const backendRole = (user as BackendUser).role ?? user.role;
  const role: UserRole =
    backendRole === "staff" || backendRole === "superadmin" || backendRole === "customer"
      ? backendRole
      : "customer";

  return {
    id: String(user.id),
    email: user.email,
    firstName,
    lastName,
    phone: user.phone,
    role,
    onboarded: true,
  };
}

function readState(): AuthState {
  if (typeof window === "undefined") {
    return { token: null, user: null, vehicles: [], prefs: {} };
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { token: null, user: null, vehicles: [], prefs: {} };

    const parsed = JSON.parse(raw) as Partial<AuthState> & { user?: BackendUser | User | null };
    return {
      token: typeof parsed.token === "string" ? parsed.token : null,
      user: normalizeUser(parsed.user ?? null),
      vehicles: Array.isArray(parsed.vehicles) ? parsed.vehicles : [],
      prefs: parsed.prefs ?? {},
    };
  } catch {
    return { token: null, user: null, vehicles: [], prefs: {} };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() => readState());

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }, [state]);

  useEffect(() => {
    if (!state.token || !state.user) return;

    let cancelled = false;
    apiRequest<{ user: BackendUser }>("/api/v1/auth/me/", {
      token: state.token,
    })
      .then((res) => {
        if (cancelled) return;
        const nextUser = normalizeUser(res.user);
        if (!nextUser) return;
        setState((prev) => ({ ...prev, user: nextUser }));
      })
      .catch(() => {
        if (cancelled) return;
        setState((prev) => ({ ...prev, token: null, user: null, vehicles: [], prefs: {} }));
      });

    return () => {
      cancelled = true;
    };
  }, [state.token]);

  const login = useCallback(async (email: string, password: string) => {
    const result = await apiRequest<AuthResponse>("/api/v1/auth/login/", {
      method: "POST",
      body: {
        email,
        password,
      },
    });

    const user = normalizeUser(result.user);
    if (!user) throw new Error("Invalid login response");

    setState((s) => ({
      ...s,
      token: result.token,
      user,
    }));

    return user;
  }, []);

  const signup = useCallback(async (data: { firstName: string; lastName: string; email: string; password: string; phone?: string }) => {
    const result = await apiRequest<AuthResponse>("/api/v1/auth/signup/", {
      method: "POST",
      body: data,
    });

    const user = normalizeUser(result.user);
    if (!user) throw new Error("Invalid signup response");

    setState((s) => ({
      ...s,
      token: result.token,
      user: {
        ...user,
        onboarded: false,
      },
    }));

    return {
      ...user,
      onboarded: false,
    };
  }, []);

  const loginWithToken = useCallback(async (nextToken: string) => {
    const result = await apiRequest<{ user: BackendUser }>("/api/v1/auth/me/", {
      token: nextToken,
    });
    const user = normalizeUser(result.user);
    if (!user) throw new Error("Invalid session response");

    setState((s) => ({
      ...s,
      token: nextToken,
      user: {
        ...user,
        onboarded: false,
      },
    }));
    return {
      ...user,
      onboarded: false,
    };
  }, []);

  const logout = useCallback(() => {
    setState({ token: null, user: null, vehicles: [], prefs: {} });
  }, []);

  const completeOnboarding = useCallback((prefs: OnboardingPrefs, primaryVehicle?: Omit<SavedVehicle, "id">) => {
    setState((s) => {
      if (!s.user) return s;
      const next: AuthState = {
        ...s,
        user: { ...s.user, onboarded: true },
        prefs: { ...s.prefs, ...prefs },
        vehicles: primaryVehicle
          ? [{ ...primaryVehicle, id: crypto.randomUUID(), primary: true }, ...s.vehicles]
          : s.vehicles,
      };
      return next;
    });
  }, []);

  const addVehicle = useCallback((v: Omit<SavedVehicle, "id">) => {
    const vehicle: SavedVehicle = { ...v, id: crypto.randomUUID() };
    setState((s) => ({ ...s, vehicles: [vehicle, ...s.vehicles] }));
    return vehicle;
  }, []);

  const removeVehicle = useCallback((id: string) => {
    setState((s) => ({ ...s, vehicles: s.vehicles.filter((v) => v.id !== id) }));
  }, []);

  const updatePrefs = useCallback((p: Partial<OnboardingPrefs>) => {
    setState((s) => ({ ...s, prefs: { ...s.prefs, ...p } }));
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      isAuthenticated: !!state.user && !!state.token,
      role: state.user?.role ?? "guest",
      login,
      signup,
      loginWithToken,
      logout,
      completeOnboarding,
      addVehicle,
      removeVehicle,
      updatePrefs,
    }),
    [state, login, signup, loginWithToken, logout, completeOnboarding, addVehicle, removeVehicle, updatePrefs],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
