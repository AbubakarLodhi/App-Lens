import { GoogleOAuthProvider } from "@react-oauth/google";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import Layout from "./components/Layout";
import ProtectedRoute from "./components/ProtectedRoute";
import { AppProvider } from "./context/AppContext";
import { AuthProvider } from "./context/AuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import ApiTests from "./pages/ApiTests";
import BrokenLinks from "./pages/BrokenLinks";
import ConsoleLogs from "./pages/ConsoleLogs";
import Dashboard from "./pages/Dashboard";
import DemoPage from "./pages/DemoPage";
import Login from "./pages/Login";
import MobileApps from "./pages/MobileApps";
import Monitoring from "./pages/Monitoring";
import PlainTests from "./pages/PlainTests";
import Explore from "./pages/Explore";
import SharedReport from "./pages/SharedReport";
import Integrations from "./pages/Integrations";
import PublicStatus from "./pages/PublicStatus";
import Projects from "./pages/Projects";
import Reports from "./pages/Reports";
import Screenshots from "./pages/Screenshots";
import SignUp from "./pages/SignUp";
import TestCases from "./pages/TestCases";
import UIInspector from "./pages/UIInspector";
import VideoRecording from "./pages/VideoRecording";
import "./styles/global.css";
import "./styles/theme.css";

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "";

function AppRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<SignUp />} />
        <Route path="/demo" element={<DemoPage />} />
        <Route path="/share/:token" element={<SharedReport />} />
        <Route path="/status/:slug" element={<PublicStatus />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<Layout />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/inspector" element={<UIInspector />} />
            <Route path="/links" element={<BrokenLinks />} />
            <Route path="/api-tests" element={<ApiTests />} />
            <Route path="/console" element={<ConsoleLogs />} />
            <Route path="/screenshots" element={<Screenshots />} />
            <Route path="/monitoring" element={<Monitoring />} />
            <Route path="/recording" element={<VideoRecording />} />
            <Route path="/test-cases" element={<TestCases />} />
            <Route path="/plain-tests" element={<PlainTests />} />
            <Route path="/explore" element={<Explore />} />
            <Route path="/integrations" element={<Integrations />} />
            <Route path="/mobile" element={<MobileApps />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/projects" element={<Projects />} />
          </Route>
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

function App() {
  const app = (
    <ThemeProvider>
      <AuthProvider>
        <AppProvider>
          <AppRoutes />
        </AppProvider>
      </AuthProvider>
    </ThemeProvider>
  );

  if (GOOGLE_CLIENT_ID.endsWith(".apps.googleusercontent.com")) {
    return <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>{app}</GoogleOAuthProvider>;
  }

  return app;
}

export default App;
