// Line icons for the therapist area (24px grid, 1.8px stroke, currentColor), matching the Figma style.
import type { SVGProps } from "react";

const Icon = ({ children, ...props }: SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>
    {children}
  </svg>
);

export const BellIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><path d="M6 9.5a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4s2-1.5 2-6.5" /><path d="M10 19.5a2.2 2.2 0 0 0 4 0" /></Icon>;
export const SettingsIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></Icon>;
export const HomeIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><path d="M3.5 10.5 12 3.5l8.5 7" /><path d="M5.5 9v11h13V9" /><path d="M10 20v-5.5h4V20" /></Icon>;
export const PersonIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><circle cx="12" cy="8" r="3.6" /><path d="M5 20c.6-3.6 3.4-5.6 7-5.6s6.4 2 7 5.6" /></Icon>;
export const PatientsIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><circle cx="9" cy="8.5" r="3.2" /><path d="M3 19.5c.5-3.2 2.9-5 6-5s5.5 1.8 6 5" /><path d="M15.5 5.6a3.1 3.1 0 0 1 0 5.8" /><path d="M17.5 14.8c1.9.6 3.2 2.2 3.5 4.7" /></Icon>;
export const CalendarIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" /></Icon>;
export const VrIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><path d="M4.5 8h15A1.5 1.5 0 0 1 21 9.5v5a2.5 2.5 0 0 1-2.5 2.5h-3l-2-2.3a2 2 0 0 0-3 0l-2 2.3h-3A2.5 2.5 0 0 1 3 14.5v-5A1.5 1.5 0 0 1 4.5 8Z" /><circle cx="8" cy="12.2" r="1.4" /><circle cx="16" cy="12.2" r="1.4" /></Icon>;
export const ChevronRightIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><path d="m9.5 6 6 6-6 6" /></Icon>;
export const BackIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><path d="m14.5 6-6 6 6 6" /></Icon>;
export const ShieldIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><path d="M12 3 5 6v5.5c0 4.4 3 7.9 7 9.5 4-1.6 7-5.1 7-9.5V6z" /><path d="m9 12 2.2 2.2L15.5 10" /></Icon>;
export const GlobeIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z" /></Icon>;
export const HelpIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><circle cx="12" cy="12" r="9" /><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6" /><path d="M12 17.2h.01" /></Icon>;
export const SignOutIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" /><path d="M10 8l-4 4 4 4M6 12h10" /></Icon>;
export const ClockIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Icon>;
export const CheckIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><path d="m5.5 12.5 4.2 4.2 8.8-9.4" /></Icon>;
export const CheckCircleIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><circle cx="12" cy="12" r="8.5" /><path d="m8.3 12.3 2.6 2.6 4.9-5.3" /></Icon>;
export const CloseIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></Icon>;
export const SearchIcon = (p: SVGProps<SVGSVGElement>) => <Icon {...p}><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></Icon>;

/** Mood faces from very low (0) to very good (4). */
export function MoodFace({ level, ...p }: { level: 0 | 1 | 2 | 3 | 4 } & SVGProps<SVGSVGElement>) {
  const mouths = ["M8.2 16.4c1.9-2.1 5.7-2.1 7.6 0", "M8.8 15.8c1.6-1.2 4.8-1.2 6.4 0", "M9 15.2h6", "M8.8 14.6c1.6 1.2 4.8 1.2 6.4 0", "M8.2 14c1.9 2.3 5.7 2.3 7.6 0"];
  return (
    <Icon {...p}>
      <circle cx="12" cy="12" r="8.5" />
      {level === 0 ? <path d="M8.3 9.2l1.6 1M15.7 9.2l-1.6 1" /> : <path d="M9.2 10h.01M14.8 10h.01" strokeWidth="2.4" />}
      <path d={mouths[level]} />
    </Icon>
  );
}
