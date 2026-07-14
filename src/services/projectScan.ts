import type { Project, ProjectScanScope } from "../types";
import { DEFAULT_PROJECT_SCAN_SCOPE } from "../types";

export function getProjectScanScope(project: Project | null | undefined): ProjectScanScope {
  return project?.scanScope ?? DEFAULT_PROJECT_SCAN_SCOPE;
}

export function isProjectLiveScan(project: Project | null | undefined): boolean {
  return !!project?.liveScan;
}

export function parseCustomScanUrlsText(text: string): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const line of text.split(/\n+/)) {
    const trimmed = line.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    urls.push(trimmed);
  }
  return urls;
}

export function formatCustomScanUrls(urls: string[] | undefined): string {
  return (urls ?? []).join("\n");
}

export function getProjectCustomScanUrls(project: Project | null | undefined): string[] {
  return project?.customScanUrls ?? [];
}

export function isScanOnlyCustomUrls(project: Project | null | undefined): boolean {
  return !!project?.scanOnlyCustomUrls && getProjectCustomScanUrls(project).length > 0;
}
