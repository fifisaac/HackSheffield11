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
  if (error instanceof Error && error.message.startsWith("410 ")) {
    // The lecturer ended the lecture: games and questions are closed; the page shows the recap.
    return <p className="note">This lecture has ended. Thanks for taking part!</p>;
  }
  return <p className="note">Could not load this. Try again in a moment.</p>;
}
