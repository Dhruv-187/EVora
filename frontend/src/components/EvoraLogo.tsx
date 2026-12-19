export function EvoraLogoMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 28 28"
      fill="none"
      className={className}
      aria-label="EVora emblem"
    >
      {/* Protective Shield Outline */}
      <path
        d="M14 2L26 4.8V13L23.6 18.8L14 26L4.4 18.8L2 13V4.8L14 2ZM14 3.44L3.4 5.91V12.72L5.55 17.91L14 24.25L22.45 17.91L24.6 12.72V5.91L14 3.44Z"
        fillRule="evenodd"
        clipRule="evenodd"
        fill="#3BD2C4"
      />
      {/* EVora Volt Monogram */}
      <path
        d="M6.2 8.3H10.4L13.25 15.05L16.65 7H22L17.65 12.45H20.1L12.65 21.1L6.2 8.3Z"
        fill="#3BD2C4"
      />
    </svg>
  );
}
