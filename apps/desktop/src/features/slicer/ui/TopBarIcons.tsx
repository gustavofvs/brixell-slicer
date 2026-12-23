export interface TopBarIconProps {
  active?: boolean;
  className?: string;
}

/** Rounded modern house icon for the Home tab. */
export function HomeTabIcon({ active = false, className }: TopBarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
      stroke="currentColor"
      strokeWidth={active ? 1.9 : 1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        d="M3.5 10.6L10.72 4.66a2 2 0 0 1 2.56 0l7.22 5.94a1.5 1.5 0 0 1 .5 1.12V18.5a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 18.5v-6.78c0-.43.19-.84.5-1.12Z"
        fill="currentColor"
        fillOpacity={active ? 0.16 : 0}
        className="transition-[fill-opacity] duration-200"
      />
      <path d="M9.5 21v-5.2a1.8 1.8 0 0 1 1.8-1.8h1.4a1.8 1.8 0 0 1 1.8 1.8V21" />
    </svg>
  );
}

/** Sliders in a shared frame: settings that people pass on, for the Community tab. */
export function CommunityTabIcon({ active = false, className }: TopBarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
      stroke="currentColor"
      strokeWidth={active ? 1.9 : 1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle
        cx="9"
        cy="8.2"
        r="3.7"
        fill="currentColor"
        fillOpacity={active ? 0.18 : 0}
        className="transition-[fill-opacity] duration-200"
      />
      <path d="M2.8 19.8a6.2 6.2 0 0 1 12.4 0" />
      <path d="M15.6 4.9a3.7 3.7 0 0 1 0 6.6" />
      <path d="M17.9 14.6a6.2 6.2 0 0 1 3.3 5.2" />
    </svg>
  );
}

/** A piece that fits into others, for the Plugins tab. */
export function PluginsTabIcon({ active = false, className }: TopBarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
      stroke="currentColor"
      strokeWidth={active ? 1.9 : 1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        d="M4 9.2a1.7 1.7 0 0 1 1.7-1.7h2.6c.5 0 .8-.5.7-1a2.4 2.4 0 1 1 4.6 0c-.1.5.2 1 .7 1h2.5a1.7 1.7 0 0 1 1.7 1.7v2.3c0 .5.4.8.9.7a2.4 2.4 0 1 1 0 4.6c-.5-.1-.9.2-.9.7v1.8a1.7 1.7 0 0 1-1.7 1.7H5.7A1.7 1.7 0 0 1 4 19.3Z"
        fill="currentColor"
        fillOpacity={active ? 0.16 : 0}
        className="transition-[fill-opacity] duration-200"
      />
    </svg>
  );
}

/** Cohesive 3D models gallery mark for the Hub tab. */
export function HubTabIcon({ active = false, className }: TopBarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
      stroke="currentColor"
      strokeWidth={active ? 1.9 : 1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
      <rect
        x="13.95"
        y="3.95"
        width="6.1"
        height="6.1"
        rx="1.6"
        transform="rotate(45 17 7)"
        fill="currentColor"
        fillOpacity={active ? 0.18 : 0}
        className="transition-[fill-opacity] duration-200"
      />
    </svg>
  );
}

/** Crisp isometric 3D cube with highlighted top facet for the Prepare tab. */
export function PrepareTabIcon({ active = false, className }: TopBarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
      stroke="currentColor"
      strokeWidth={active ? 1.9 : 1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        d="M12 3.1L19.7 7.55 12 12 4.3 7.55 12 3.1Z"
        fill="currentColor"
        fillOpacity={active ? 0.18 : 0}
        className="transition-[fill-opacity] duration-200"
      />
      <path d="M20 8.2v7.6a1.8 1.8 0 0 1-.9 1.56l-6.2 3.58a1.8 1.8 0 0 1-1.8 0l-6.2-3.58A1.8 1.8 0 0 1 4 15.8V8.2a1.8 1.8 0 0 1 .9-1.56l6.2-3.58a1.8 1.8 0 0 1 1.8 0l6.2 3.58A1.8 1.8 0 0 1 20 8.2Z" />
      <path d="M4.3 7.6L12 12l7.7-4.4" />
      <path d="M12 12v8.9" />
    </svg>
  );
}

/** Stacked sliced layers with highlighted top layer for the Preview tab. */
export function PreviewTabIcon({ active = false, className }: TopBarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
      stroke="currentColor"
      strokeWidth={active ? 1.9 : 1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path
        d="M12 3.5L20.5 8 12 12.5 3.5 8 12 3.5Z"
        fill="currentColor"
        fillOpacity={active ? 0.18 : 0}
        className="transition-[fill-opacity] duration-200"
      />
      <path d="M3.5 12.2L12 16.7l8.5-4.5" />
      <path d="M3.5 16.4L12 20.9l8.5-4.5" />
    </svg>
  );
}

/** Sleek 3D printer gantry frame with extruder nozzle and heated bed for the Printer tab. */
export function PrinterTabIcon({ active = false, className }: TopBarIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
      stroke="currentColor"
      strokeWidth={active ? 1.9 : 1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4.5 20V5.8A2.3 2.3 0 0 1 6.8 3.5h10.4a2.3 2.3 0 0 1 2.3 2.3V20" />
      <path d="M4.5 9.5h15" />
      <path
        d="M9.6 9.5h4.8v2.6a1 1 0 0 1-.4.8L12 14.4l-2-1.5a1 1 0 0 1-.4-.8V9.5Z"
        fill="currentColor"
        fillOpacity={active ? 0.18 : 0}
        className="transition-[fill-opacity] duration-200"
      />
      <path
        d="M6.8 18.2h10.4a.8.8 0 0 1 .8.8v1H6v-1a.8.8 0 0 1 .8-.8Z"
        fill="currentColor"
        fillOpacity={active ? 0.16 : 0}
        className="transition-[fill-opacity] duration-200"
      />
      <path d="M3 20h18" />
    </svg>
  );
}
