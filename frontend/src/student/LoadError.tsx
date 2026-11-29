import { Link } from "react-router-dom";
import { needsLogin } from "./data";
import "../login/login.css";

export default function LoadError({ error }: { error: unknown }) {
  if (needsLogin(error)) {
    return (
      <p className="note">
        <Link to="/login" className="focus-ring">
          Log in
        </Link>{" "}
        as a student to see your games.
      </p>
    );
  }
  return <p className="note">Could not load this. Try again in a moment.</p>;
}
