import type { SVGProps } from "react";

/** Small line-icon set (24px grid, 1.8px stroke) used by the app shell. */
export type IconName =
  | "dashboard" | "inspector" | "links" | "api" | "console" | "screenshots" | "monitoring"
  | "recording" | "testcases" | "plaintests" | "explore" | "mobile" | "reports" | "projects"
  | "integrations" | "demo" | "sun" | "moon" | "chevronLeft" | "logout" | "globe" | "menu"
  | "scan" | "stop" | "reset";

const PATHS: Record<IconName, string[]> = {
  dashboard: ["M4 4h7v7H4z", "M13 4h7v4h-7z", "M13 10h7v10h-7z", "M4 13h7v7H4z"],
  inspector: ["M12 3v3", "M12 18v3", "M3 12h3", "M18 12h3", "M12 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10z", "M12 11a1 1 0 1 0 0 2a1 1 0 1 0 0-2z"],
  links: ["M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1", "M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"],
  api: ["M8 4c-2 0-3 1-3 3v2c0 1.5-1 3-2 3c1 0 2 1.5 2 3v2c0 2 1 3 3 3", "M16 4c2 0 3 1 3 3v2c0 1.5 1 3 2 3c-1 0-2 1.5-2 3v2c0 2-1 3-3 3"],
  console: ["M4 5h16v14H4z", "M8 10l3 2l-3 2", "M13 15h3"],
  screenshots: ["M4 5h16v14H4z", "M4 16l5-5l4 4l2-2l5 5", "M15.5 8.5a1 1 0 1 0 0 .01"],
  monitoring: ["M2 12s3.5-7 10-7s10 7 10 7s-3.5 7-10 7S2 12 2 12z", "M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z"],
  recording: ["M3 7h12v10H3z", "M15 10.5l6-3.5v10l-6-3.5"],
  testcases: ["M9 6h11", "M9 12h11", "M9 18h11", "M4 6l1 1l2-2", "M4 12l1 1l2-2", "M4 18l1 1l2-2"],
  plaintests: ["M4 5h16v11H9l-5 4z", "M8 9h8", "M8 12h5"],
  explore: ["M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z", "M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"],
  mobile: ["M7 3h10v18H7z", "M11 18h2"],
  reports: ["M5 20V10", "M10 20V4", "M15 20v-7", "M20 20v-4", "M3 20h18"],
  projects: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
  integrations: ["M9 3v5", "M15 3v5", "M6 8h12v3a6 6 0 0 1-12 0z", "M12 17v4"],
  demo: ["M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z", "M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"],
  sun: ["M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8z", "M12 2v2", "M12 20v2", "M4.9 4.9l1.4 1.4", "M17.7 17.7l1.4 1.4", "M2 12h2", "M20 12h2", "M4.9 19.1l1.4-1.4", "M17.7 6.3l1.4-1.4"],
  moon: ["M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"],
  chevronLeft: ["M15 6l-6 6l6 6"],
  logout: ["M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3", "M10 16l-4-4l4-4", "M6 12h10"],
  globe: ["M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z", "M3 12h18", "M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9z"],
  menu: ["M4 6h16", "M4 12h16", "M4 18h16"],
  scan: ["M4 8V5a1 1 0 0 1 1-1h3", "M16 4h3a1 1 0 0 1 1 1v3", "M20 16v3a1 1 0 0 1-1 1h-3", "M8 20H5a1 1 0 0 1-1-1v-3", "M7 12h10"],
  stop: ["M7 7h10v10H7z"],
  reset: ["M4 12a8 8 0 1 0 2.3-5.7L4 8.5", "M4 4v4.5h4.5"],
};

export default function Icon({ name, size = 18, ...rest }: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {PATHS[name].map((d) => <path key={d} d={d} />)}
    </svg>
  );
}
