import HealthScoreCard from "../components/HealthScoreCard";
import DashboardOverview from "../components/DashboardOverview";
import PageHeader from "../components/PageHeader";
import ScanAgent from "../components/ScanAgent";
import ScanAiReview from "../components/ScanAiReview";
import ScanResults from "../components/ScanResults";
import { useApp } from "../context/AppContext";

export default function Dashboard() {
  const { activeProject, lastAnalysis } = useApp();

  return (
    <div>
      <PageHeader
        title="AppLens Dashboard"
        description={`Paste a link and click Scan Now — results appear as a clear summary below. Project: ${activeProject?.name ?? "None"}`}
      />

      <HealthScoreCard />

      <ScanResults />

      {lastAnalysis && <ScanAiReview key={`${lastAnalysis.url}|${lastAnalysis.analyzedAt}`} analysis={lastAnalysis} />}
      {lastAnalysis && <ScanAgent analysis={lastAnalysis} />}

      <DashboardOverview />
    </div>
  );
}
