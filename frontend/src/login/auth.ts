import users from "../../../contracts/samples/users.json";
import { api } from "../shared/api";
import type { LoginIn, User } from "../shared/contracts";

// Sample data is on until the backend endpoints exist.
// To use the real backend, run with VITE_USE_SAMPLES=false.
export const USE_SAMPLES = import.meta.env.VITE_USE_SAMPLES !== "false";

export async function login(details: LoginIn): Promise<User> {
  if (!USE_SAMPLES) {
    return api<User>("/login", { method: "POST", body: JSON.stringify(details) });
  }
  // Sample mode: the username picks the role and the password is not checked.
  const user = (users as User[]).find((u) => u.role === details.username.trim().toLowerCase());
  if (!user) throw new Error("401 Unauthorized");
  return user;
}
