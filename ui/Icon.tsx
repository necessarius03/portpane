const PATHS = {
  search: "M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM20 20l-3.500-3.500",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M17.200 7a2.200 2.200 0 1 1-4.400 0 2.200 2.200 0 0 1 4.400 0ZM11.200 17a2.200 2.200 0 1 1-4.400 0 2.200 2.200 0 0 1 4.400 0Z",
  open: "M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4",
  stop: "M12 4v8M7.500 6.800a7.500 7.500 0 1 0 9 0",
  admin: "M12 3l7.500 3v5.500c0 4.500-3 7.800-7.500 9.500-4.500-1.700-7.500-5-7.500-9.500V6zM9 12l2.200 2.200L15.300 10",
  cancel: "M5.500 5.500l13 13M18.500 5.500l-13 13",
  back: "m14.500 5-7 7 7 7",
  opened: "M5 9l7 7 7-7",
  closed: "M9 5l7 7-7 7",
};

export function Icon({ name, size = 16, weight = 1.9 }: { name: keyof typeof PATHS; size?: number; weight?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}
