import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { login, USE_SAMPLES } from "./auth";
import "./login.css";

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
    <form onSubmit={submit} className="login">
      <h1>Log in</h1>
      {USE_SAMPLES && (
        <p className="note">
          Sample mode: enter "lecturer" or "student" with any made-up password.
        </p>
      )}
      <label>
        Username
        <input className="focus-ring" value={username} onChange={(e) => setUsername(e.target.value)}
          autoComplete="username" required />
      </label>
      <label>
        Password
        <input className="focus-ring" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password" required />
      </label>
      {error && <p role="alert" className="error">{error}</p>}
      <button className="btn focus-ring" disabled={busy}>
        {busy ? "Logging in..." : "Log in"}
      </button>
    </form>
  );
}
