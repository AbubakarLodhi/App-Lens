import type { ConsoleLogEntry, ProjectSiteAuth, ColorSchemeEntry, UIElementInfo } from "./index";

export {};

declare global {
  interface Window {
    applens?: {
      fetchPage?: (url: string) => Promise<{ html: string; status: number }>;
      captureConsole?: (url: string, waitMs?: number) => Promise<ConsoleLogEntry[]>;
      checkLink?: (
        url: string,
      ) => Promise<{
        status: number | "error" | "skipped" | "unverified";
        error?: string;
        reason?: string;
      }>;
      capturePage?: (
        url: string,
        waitMs?: number,
        auth?: ProjectSiteAuth | null,
      ) => Promise<{
        elements: UIElementInfo[];
        colors: ColorSchemeEntry[];
        consoleEntries: ConsoleLogEntry[];
        links: { url: string; text: string }[];
        html: string;
      }>;
      captureScreenshot?: (
        url: string,
        waitMs?: number,
        auth?: ProjectSiteAuth | null,
      ) => Promise<{
        previewDataUrl: string;
        fullDataUrl: string;
        width: number;
        height: number;
      }>;
      captureUi?: (
        url: string,
        waitMs?: number,
        auth?: ProjectSiteAuth | null,
      ) => Promise<{
        elements: UIElementInfo[];
        colors: ColorSchemeEntry[];
      }>;
      focusApp?: () => Promise<void>;
    };
  }
}
