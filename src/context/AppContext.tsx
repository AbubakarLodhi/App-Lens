import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useUserLocalStorage } from "../hooks/useUserLocalStorage";
import { setActiveMediaUser } from "../services/mediaStorageScope";
import type {
  ConsoleLogEntry,
  PageAnalysis,
  Project,
  ScanState,
  Screenshot,
  TestCase,
  TestReport,
  VideoRecording,
} from "../types";
import { useAuth } from "./AuthContext";

const INITIAL_SCAN: ScanState = {
  phase: "idle",
  progress: 0,
  message: "",
  result: null,
  error: null,
  liveScan: false,
  liveSteps: [],
};

interface AppContextValue {
  projects: Project[];
  setProjects: (value: Project[] | ((prev: Project[]) => Project[])) => void;
  activeProjectId: string | null;
  setActiveProjectId: (id: string | null) => void;
  activeProject: Project | null;
  targetUrl: string;
  setTargetUrl: (url: string) => void;
  testCases: TestCase[];
  setTestCases: (value: TestCase[] | ((prev: TestCase[]) => TestCase[])) => void;
  consoleLogs: ConsoleLogEntry[];
  setConsoleLogs: (value: ConsoleLogEntry[] | ((prev: ConsoleLogEntry[]) => ConsoleLogEntry[])) => void;
  screenshots: Screenshot[];
  setScreenshots: (value: Screenshot[] | ((prev: Screenshot[]) => Screenshot[])) => void;
  videos: VideoRecording[];
  setVideos: (value: VideoRecording[] | ((prev: VideoRecording[]) => VideoRecording[])) => void;
  reports: TestReport[];
  setReports: (value: TestReport[] | ((prev: TestReport[]) => TestReport[])) => void;
  scanState: ScanState;
  setScanState: (value: ScanState | ((prev: ScanState) => ScanState)) => void;
  lastAnalysis: PageAnalysis | null;
}

const AppContext = createContext<AppContextValue | null>(null);

function defaultProjectForUser(userId: string): Project {
  const now = new Date().toISOString();
  return {
    id: `default-${userId}`,
    name: "Default Project",
    description: "Starter project for AppLens testing",
    baseUrl: "http://localhost:5173/demo",
    createdAt: now,
    updatedAt: now,
  };
}

function AppProviderInner({ userId, children }: { userId: string; children: ReactNode }) {
  const defaultProject = useMemo(() => defaultProjectForUser(userId), [userId]);

  const [projects, setProjects] = useUserLocalStorage<Project[]>(userId, "projects", [
    defaultProject,
  ]);
  const [activeProjectId, setActiveProjectId] = useUserLocalStorage<string | null>(
    userId,
    "active-project",
    defaultProject.id,
  );
  const [targetUrl, setTargetUrl] = useUserLocalStorage(
    userId,
    "target-url",
    defaultProject.baseUrl,
  );
  const [testCases, setTestCases] = useUserLocalStorage<TestCase[]>(userId, "test-cases", []);
  const [consoleLogs, setConsoleLogs] = useUserLocalStorage<ConsoleLogEntry[]>(
    userId,
    "console-logs",
    [],
  );
  const [screenshots, setScreenshots] = useUserLocalStorage<Screenshot[]>(userId, "screenshots", []);
  const [videos, setVideos] = useUserLocalStorage<VideoRecording[]>(userId, "videos", []);
  const [reports, setReports] = useUserLocalStorage<TestReport[]>(userId, "reports", []);
  const [scanState, setScanState] = useState<ScanState>(INITIAL_SCAN);

  useEffect(() => {
    setActiveMediaUser(userId);
  }, [userId]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [projects, activeProjectId],
  );

  const lastAnalysis = scanState.result;

  const value = useMemo(
    () => ({
      projects,
      setProjects,
      activeProjectId,
      setActiveProjectId,
      activeProject,
      targetUrl,
      setTargetUrl,
      testCases,
      setTestCases,
      consoleLogs,
      setConsoleLogs,
      screenshots,
      setScreenshots,
      videos,
      setVideos,
      reports,
      setReports,
      scanState,
      setScanState,
      lastAnalysis,
    }),
    [
      projects,
      setProjects,
      activeProjectId,
      setActiveProjectId,
      activeProject,
      targetUrl,
      setTargetUrl,
      testCases,
      setTestCases,
      consoleLogs,
      setConsoleLogs,
      screenshots,
      setScreenshots,
      videos,
      setVideos,
      reports,
      setReports,
      scanState,
      lastAnalysis,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();

  if (!user) {
    return <>{children}</>;
  }

  return (
    <AppProviderInner userId={user.id} key={user.id}>
      {children}
    </AppProviderInner>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider while signed in");
  return ctx;
}
