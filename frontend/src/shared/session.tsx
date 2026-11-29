/** Who is logged in, and which pages they may open (B6). The server checks every API call too;
 * this only keeps people on pages that will work for them. Off in sample mode, which has no backend. */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { USE_SAMPLES } from "../login/auth";
import "../login/login.css";
import { api } from "./api";
import type { User } from "./contracts";

type Role = User["role"];

/** The answer to GET /api/me, and the page it was asked on. */
type Check = { path: string; user: User | null; error: boolean };

type Session = {
  sample: boolean;
  check: Check | undefined; // undefined until the first answer
  logout: () => Promise<void>;
};

const SessionContext = createContext<Session>({ sample: USE_SAMPLES, check: undefined, logout: async () => {} });

export const useSession = () => useContext(SessionContext);

export const homeFor = (role: Role) => (role === "lecturer" ? "/lecturer" : "/student");

/** Asks the server again on every page change, so a login or logout on any screen is picked up. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [check, setCheck] = useState<Check>();

  useEffect(() => {
    if (USE_SAMPLES) return;
    let current = true;
    api<User>("/me")
      .then((user) => current && setCheck({ path: pathname, user, error: false }))
      .catch((e: unknown) => {
        const loggedOut = e instanceof Error && e.message.startsWith("401");
        if (current) setCheck({ path: pathname, user: null, error: !loggedOut });
      });
    return () => {
      current = false;
    };
  }, [pathname]);

  const logout = useCallback(async () => {
    try {
      await api("/logout", { method: "POST" });
    } catch {
      // Already logged out.
    }
    setCheck({ path: "/login", user: null, error: false });
    navigate("/login");
  }, [navigate]);

  return (
    <SessionContext.Provider value={{ sample: USE_SAMPLES, check, logout }}>{children}</SessionContext.Provider>
  );
}

const Waiting = () => <p className="note">Checking your login...</p>;
const Unreachable = () => (
  <p role="alert" className="error">
    Could not reach the server. Please try again.
  </p>
);

/** Shows the page only to a logged-in user with this role. Others go to the login page or their own home. */
export function RequireRole({ role, children }: { role: Role; children: ReactNode }) {
  const { sample, check } = useSession();
  const { pathname } = useLocation();
  if (sample || check?.user?.role === role) return <>{children}</>;
  // Anything else may be out of date (for example straight after logging in), so wait for this page's answer.
  if (!check || check.path !== pathname) return <Waiting />;
  if (check.error) return <Unreachable />;
  return <Navigate to={check.user ? homeFor(check.user.role) : "/login"} replace />;
}

/** "/" sends a logged-in user to their home page and everyone else to the login page. */
export function HomeRedirect() {
  const { sample, check } = useSession();
  const { pathname } = useLocation();
  if (sample) return <Navigate to="/login" replace />;
  if (!check || check.path !== pathname) return <Waiting />;
  if (check.error) return <Unreachable />;
  return <Navigate to={check.user ? homeFor(check.user.role) : "/login"} replace />;
}
