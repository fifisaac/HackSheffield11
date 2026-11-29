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
  return (
    <nav className="topbar">
      <span className="brand">Lecture Games</span>
      {sample ? (
        <>
          <Link to="/login">Log in</Link>
          <Link to="/lecturer">Lecturer</Link>
          <Link to="/student">Student</Link>
        </>
      ) : user?.lecture_id ? (
        // A guest who joined by QR code: anonymous, one lecture, no logging out (they would need to scan again).
        <span className="who">Anonymous</span>
      ) : user ? (
        <>
          <Link to={homeFor(user.role)}>Home</Link>
          <span className="who">{user.display_name}</span>
          <button onClick={logout}>Log out</button>
        </>
      ) : (
        <Link to="/login">Log in</Link>
      )}
    </nav>
  );
}

// Every screen is routed here already. Build inside the page files.
// Lecturer and student pages are only shown to that role (see session.tsx).
export default function App() {
  return (
    <SessionProvider>
      <Nav />
      <main className="page">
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
