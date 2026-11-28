import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { login, USE_SAMPLES } from "./auth";

const field = "mt-1 block w-full rounded border border-gray-400 px-3 py-2";

export default function LoginPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const user = await login({ username, password });
      navigate(user.role === "lecturer" ? "/lecturer" : "/student");
    } catch (e) {
      const wrongDetails = e instanceof Error && e.message.startsWith("401");
      setError(wrongDetails ? "Wrong username or password." : "Could not log in. Please try again.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-sm space-y-4">
      <h1 className="text-xl font-semibold">Log in</h1>
      {USE_SAMPLES && (
        <p className="text-sm text-gray-600">
          Sample mode: enter "lecturer" or "student" with any made-up password.
        </p>
      )}
      <label className="block">
        Username
        <input className={field} value={username} onChange={(e) => setUsername(e.target.value)}
          autoComplete="username" required />
      </label>
      <label className="block">
        Password
        <input className={field} type="password" value={password} onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password" required />
      </label>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <button className="rounded bg-gray-900 px-4 py-2 text-white disabled:opacity-50" disabled={busy}>
        {busy ? "Logging in..." : "Log in"}
      </button>
    </form>
  );
}
