export function EvoraLogoMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 36 36"
      fill="none"
      className={className}
      aria-label="EVora emblem"
    >
      <rect width="36" height="36" rx="9" fill="#16404A" />
      <rect
        x="1"
        y="1"
        width="34"
        height="34"
        rx="8"
        stroke="#3BD2C4"
        strokeOpacity="0.45"
        strokeWidth="1.5"
      />
      <path
        d="M10.5 11.5H22M10.5 18H19.5M10.5 24.5H22"
        stroke="#F2F6FA"
        strokeWidth="2.3"
        strokeLinecap="round"
      />
      <path
        d="M10.5 11.5V24.5"
        stroke="#3BD2C4"
        strokeWidth="2.3"
        strokeLinecap="round"
      />
      <path
        d="M25.8 13.5L22.6 18H26.2L23 22.8"
        stroke="#3BD2C4"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
