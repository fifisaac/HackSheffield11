import { Link, Outlet, Route, Routes, useLocation } from "react-router-dom";
import ApprovalPage from "../lecturer/ApprovalPage";
import DashboardPage from "../lecturer/DashboardPage";
import ReleasePage from "../lecturer/ReleasePage";
import UploadPage from "../lecturer/UploadPage";
import JoinPage from "../login/JoinPage";
import LoginPage from "../login/LoginPage";
import StudentHome from "../student/StudentHome";
import StudentPanel from "../student/StudentPanel";
import { HomeRedirect, homeFor, RequireRole, SessionProvider, useSession } from "./session";

function Nav() {
  const { sample, check, logout } = useSession();
  const { pathname } = useLocation();
  const user = check?.user;
  if (pathname.startsWith("/join/")) return null; // the join screen stands alone
  if (sample) {
    return (
      <nav className="mb-6 flex gap-4 underline">
        <Link to="/login">Log in</Link>
        <Link to="/lecturer">Lecturer</Link>
        <Link to="/student">Student</Link>
      </nav>
    );
  }
  return (
    <nav className="mb-6 flex items-center gap-4">
      {user?.lecture_id ? (
        // A guest who joined by QR code: anonymous, one lecture, no logging out (they would need to scan again).
        <span className="ml-auto rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-600">Anonymous</span>
      ) : user ? (
        <>
          <Link className="underline" to={homeFor(user.role)}>
            Home
          </Link>
          <span className="ml-auto text-gray-600">{user.display_name}</span>
          <button className="underline" onClick={logout}>
            Log out
          </button>
        </>
      ) : (
        <Link className="underline" to="/login">
          Log in
        </Link>
      )}
    </nav>
  );
}

// Every screen is routed here already. Build inside the page files.
// Lecturer and student pages are only shown to that role (see session.tsx).
export default function App() {
  return (
    <SessionProvider>
      <main className="mx-auto max-w-3xl p-4">
        <Nav />
        <Routes>
          <Route path="/" element={<HomeRedirect />} />
          <Route path="/login" element={<LoginPage />} />
          {/* Anyone: scanning the lecture's QR code makes an anonymous guest of that lecture. */}
          <Route path="/join/:code" element={<JoinPage />} />
          <Route element={<RequireRole role="lecturer"><Outlet /></RequireRole>}>
            <Route path="/lecturer" element={<UploadPage />} />
            <Route path="/lecturer/lectures/:lectureId/approve" element={<ApprovalPage />} />
            <Route path="/lecturer/lectures/:lectureId/release" element={<ReleasePage />} />
            <Route path="/lecturer/lectures/:lectureId/dashboard" element={<DashboardPage />} />
          </Route>
          <Route element={<RequireRole role="student"><Outlet /></RequireRole>}>
            <Route path="/student" element={<StudentHome />} />
            <Route path="/student/lectures/:lectureId" element={<StudentPanel />} />
          </Route>
        </Routes>
      </main>
    </SessionProvider>
  );
}
