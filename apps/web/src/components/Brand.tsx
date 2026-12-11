/** Four tiles of a mosaic: the name means the small pieces a mosaic is made of. */
export function BrandMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden focusable="false">
      <rect x="2" y="2" width="9" height="9" rx="2" fill="currentColor" opacity="0.9" />
      <rect x="13" y="2" width="9" height="9" rx="2" fill="currentColor" opacity="0.45" />
      <rect x="2" y="13" width="9" height="9" rx="2" fill="currentColor" opacity="0.45" />
      <rect x="13" y="13" width="9" height="9" rx="2" fill="currentColor" opacity="0.7" />
    </svg>
  );
}
