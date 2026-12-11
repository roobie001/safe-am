"use client";

interface SafeamLogoProps {
  className?: string;
  variant?: "dark" | "fintech";
}

export function SafeamLogo({
  className = "h-12 w-12",
  variant = "dark",
}: SafeamLogoProps) {
  if (variant === "fintech") {
    return (
      <div
        className={`relative flex items-center justify-center rounded-xl bg-zinc-950 text-white shadow-xs ring-1 ring-zinc-900/10 ${className}`}
        aria-label="Safeam logo"
      >
        <svg
          viewBox="0 0 32 32"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="h-3/5 w-3/5"
        >
          <path
            d="M16 4L26 8.2V15.4C26 21.6 21.7 26.2 16 27.8C10.3 26.2 6 21.6 6 15.4V8.2L16 4Z"
            stroke="#FFFFFF"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="16" cy="15.5" r="3.2" fill="#059669" />
          <circle cx="16" cy="15.5" r="1.4" fill="#A7F3D0" />
        </svg>
      </div>
    );
  }

  return (
    <div
      className={`relative flex items-center justify-center rounded-2xl bg-gradient-to-b from-[#0F172A] to-[#060A14] border border-amber-500/25 shadow-lg shadow-black/50 ring-4 ring-amber-500/5 ${className}`}
      aria-label="Safeam logo"
    >
      <svg
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-3/5 w-3/5"
      >
        <defs>
          <linearGradient
            id="sf-gold-shield"
            x1="12"
            y1="10"
            x2="36"
            y2="38"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="#FDE047" />
            <stop offset="50%" stopColor="#EAB308" />
            <stop offset="100%" stopColor="#CA8A04" />
          </linearGradient>
          <filter
            id="sf-emerald-glow"
            x="18"
            y="18"
            width="12"
            height="12"
            filterUnits="userSpaceOnUse"
          >
            <feGaussianBlur stdDeviation="1.5" result="glow" />
            <feComposite in="SourceGraphic" in2="glow" operator="over" />
          </filter>
        </defs>

        {/* Outer Safeam escrow shield */}
        <path
          d="M 24 10 L 36 15 V 24 C 36 31.2 30.8 36.6 24 38.5 C 17.2 36.6 12 31.2 12 24 V 15 L 24 10 Z"
          stroke="url(#sf-gold-shield)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Center protected escrow node */}
        <circle
          cx="24"
          cy="24"
          r="3.6"
          fill="#10B981"
          filter="url(#sf-emerald-glow)"
        />
        <circle cx="24" cy="24" r="1.6" fill="#A7F3D0" />
      </svg>
    </div>
  );
}
