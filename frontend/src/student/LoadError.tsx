import { Link } from "react-router-dom";
import { needsLogin } from "./data";

export default function LoadError({ error }: { error: unknown }) {
  if (needsLogin(error)) {
    return (
      <p className="text-slate-500">
        <Link to="/login" className="underline">
          Log in
        </Link>{" "}
        as a student to see your games.
      </p>
    );
  }
  return <p className="text-slate-500">Could not load this. Try again in a moment.</p>;
}
