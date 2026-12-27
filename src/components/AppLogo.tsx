import { useId } from "react";

/** AppLens logo: a glossy 3D lens with a check mark, on a raised orange tile. */
export default function AppLogo({ size = 40, className = "" }: { size?: number; className?: string }) {
  const k = useId().replace(/:/g, "");
  const u = (n: string) => `url(#${n}${k})`;
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="AppLens"
    >
      <defs>
        <linearGradient id={`t${k}`} x1="0" y1="0" x2="0" y2="45" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ffb547" />
          <stop offset=".55" stopColor="#f27a12" />
          <stop offset="1" stopColor="#cf4a0c" />
        </linearGradient>
        <linearGradient id={`gl${k}`} x1="0" y1="0" x2="0" y2="20" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fff" stopOpacity=".55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`r${k}`} x1="10" y1="9" x2="31" y2="31" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ffffff" />
          <stop offset=".6" stopColor="#fff4ea" />
          <stop offset="1" stopColor="#e9cdb8" />
        </linearGradient>
        <linearGradient id={`h${k}`} x1="34" y1="29" x2="30" y2="35" gradientUnits="userSpaceOnUse">
          <stop stopColor="#ffffff" />
          <stop offset=".5" stopColor="#f1dccb" />
          <stop offset="1" stopColor="#c98f6a" />
        </linearGradient>
        <radialGradient id={`g${k}`} cx="17" cy="15.5" r="11" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fff" stopOpacity=".55" />
          <stop offset=".55" stopColor="#fff" stopOpacity=".12" />
          <stop offset="1" stopColor="#7c2d12" stopOpacity=".18" />
        </radialGradient>
        <filter id={`s${k}`} x="-20%" y="-20%" width="150%" height="150%">
          <feDropShadow dx=".6" dy="1.6" stdDeviation="1.1" floodColor="#7c2d12" floodOpacity=".5" />
        </filter>
        <filter id={`c${k}`} x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx=".3" dy=".9" stdDeviation=".6" floodColor="#7c2d12" floodOpacity=".55" />
        </filter>
      </defs>
      <rect y="3" width="48" height="45" rx="12" fill="#9a3412" />
      <rect width="48" height="45" rx="12" fill={u("t")} />
      <path d="M12 0h24a12 12 0 0 1 12 12v3.5C34 21 14 21 0 15.5V12A12 12 0 0 1 12 0z" fill={u("gl")} />
      <g filter={u("s")} strokeLinecap="round">
        <path d="M28.6 28.4l8.2 8.2" stroke={u("h")} strokeWidth="5.6" />
        <circle cx="20.5" cy="20" r="10.4" stroke={u("r")} strokeWidth="4.2" />
      </g>
      <circle cx="20.5" cy="20" r="8.3" fill={u("g")} />
      <path d="M14.6 16.6a7 7 0 0 1 4.8-4.3" stroke="#fff" strokeOpacity=".95" strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M16 20.4l3.3 3.3 6.2-6.4"
        stroke="#fff"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
        filter={u("c")}
      />
    </svg>
  );
}
