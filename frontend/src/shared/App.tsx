import { Link, Navigate, Route, Routes } from "react-router-dom";
import ApprovalPage from "../lecturer/ApprovalPage";
import DashboardPage from "../lecturer/DashboardPage";
import ReleasePage from "../lecturer/ReleasePage";
import UploadPage from "../lecturer/UploadPage";
import LoginPage from "../login/LoginPage";
import StudentHome from "../student/StudentHome";
import StudentPanel from "../student/StudentPanel";

// Every screen is routed here already. Build inside the page files.
export default function App() {
  return (
    <main className="mx-auto max-w-3xl p-4">
      <nav className="mb-6 flex gap-4 underline">
        <Link to="/login">Log in</Link>
        <Link to="/lecturer">Lecturer</Link>
        <Link to="/student">Student</Link>
      </nav>
      <Routes>
        <Route path="/" element={<Navigate to="/login" replace />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/lecturer" element={<UploadPage />} />
        <Route path="/lecturer/lectures/:lectureId/approve" element={<ApprovalPage />} />
        <Route path="/lecturer/lectures/:lectureId/release" element={<ReleasePage />} />
        <Route path="/lecturer/lectures/:lectureId/dashboard" element={<DashboardPage />} />
        <Route path="/student" element={<StudentHome />} />
        <Route path="/student/lectures/:lectureId" element={<StudentPanel />} />
      </Routes>
    </main>
  );
}
