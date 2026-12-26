const PATHS = {
  settings: ["M4 7h8.8M17.2 7H20M4 17h2.800M11.200 17H20", "M17.200 7a2.200 2.200 0 1 1-4.400 0 2.200 2.200 0 0 1 4.400 0Z", "M11.200 17a2.200 2.200 0 1 1-4.400 0 2.200 2.200 0 0 1 4.400 0Z"],
  search: ["M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z", "m20 20-4-4"],
  back: ["m14.500 5-7 7 7 7"],
  forward: ["m9.500 5 7 7-7 7"],
  reload: ["M20 12a8 8 0 1 1-2.400-5.700M20 3v5h-5"],
  external: ["M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"],
  close: ["M6 6l12 12M18 6 6 18"],
  pick: ["M4 5h16v14H4zM9 5v14"],
  wait: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3.500 2"],
  free: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM8 12.500l2.700 2.700L16 9.800"],
  lock: ["M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3M12 14.500v2"],
  data: ["M5 6c0-1.700 3.100-3 7-3s7 1.300 7 3-3.100 3-7 3-7-1.300-7-3ZM5 6v12c0 1.700 3.100 3 7 3s7-1.300 7-3V6M5 12c0 1.700 3.100 3 7 3s7-1.300 7-3"],
  warning: ["M12 4 3 19.500h18zM12 10v4.500M12 17v.200"],
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, weight = 1.7 }: { name: IconName; size?: number; weight?: number }) {
  return (
    <svg
      aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round"
    >
      {PATHS[name].map((d) => <path key={d} d={d} />)}
    </svg>
  );
}
