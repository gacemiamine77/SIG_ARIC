// Vector SVG pictograms for critical infrastructure sectors rendered inside OpenLayers map circle markers.

const SECTOR_ICON_INNER_SVG: Record<string, string> = {
  // Énergie électrique : lightning bolt
  ENE: '<path d="M13.5 2.5L5.5 13h5.5l-1 8.5L18.5 11H13l.5-8.5z" fill="#ffffff"/>',
  // Hydrocarbures et gaz : flame
  HYD: '<path d="M12.2 2.8c.4 3.1-1.9 4.7-2.6 6.8-.5-1.1-.7-2.1-.6-3.1-2.1 1.6-3.6 4.1-3.6 6.8 0 3.7 2.9 6.7 6.6 6.7s6.6-3 6.6-6.7c0-4.4-3.2-7.5-6.4-10.5zm-.1 14.9c-1.8 0-3.1-1.3-3.1-3 0-1.3.7-2.4 2-3.4-.1 1 .4 1.8 1.2 2.2-.1-1 .3-2.1 1-2.9 1.2 1.2 2 2.5 2 3.8 0 1.9-1.3 3.3-3.1 3.3z" fill="#ffffff"/>',
  // Eau et assainissement : water droplet
  EAU: '<path d="M12 2.6S5.5 10.1 5.5 14.3a6.5 6.5 0 0 0 13 0C18.5 10.1 12 2.6 12 2.6zm-2.3 14.1a3.2 3.2 0 0 1-1.5-2.6c0-.4.3-.7.7-.7s.7.3.7.7c0 .8.4 1.3.9 1.6.3.2.4.6.2 1-.2.2-.7.3-1 0z" fill="#ffffff"/>',
  // Santé : medical cross
  SAN: '<path d="M9.6 4.5h4.8v5.1h5.1v4.8h-5.1v5.1H9.6v-5.1H4.5V9.6h5.1V4.5z" fill="#ffffff"/>',
  // Transport : road / vehicle silhouette
  TRA: '<path d="M6.2 5.5h11.6c1 0 1.7.8 1.7 1.8v8.4c0 .8-.5 1.4-1.2 1.6v1.2a1 1 0 0 1-2 0v-1H7.7v1a1 1 0 0 1-2 0v-1.2c-.7-.2-1.2-.8-1.2-1.6V7.3c0-1 .7-1.8 1.7-1.8zm.3 2v4h11v-4h-11zm1.8 7.5a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2zm7.4 0a1.1 1.1 0 1 0 0-2.2 1.1 1.1 0 0 0 0 2.2z" fill="#ffffff"/>',
  // Télécommunications : broadcast antenna & waves
  TEL: '<circle cx="12" cy="11.5" r="1.9" fill="#ffffff"/><path d="M12 13.4v6.2M8.7 14.8a4.7 4.7 0 0 1 0-6.6M15.3 8.2a4.7 4.7 0 0 1 0 6.6M6.1 17.4a8.4 8.4 0 0 1 0-11.8M17.9 5.6a8.4 8.4 0 0 1 0 11.8" fill="none" stroke="#ffffff" stroke-width="1.9" stroke-linecap="round"/>',
  // Industrie et production : factory silhouette
  IND: '<path d="M3.5 19.5V10l5.5 3V10l5.5 3V5.5h6v14H3.5zm3.5-3.2h2v1.7H7v-1.7zm4.2 0h2v1.7h-2v-1.7zm4.3 0h2v1.7h-2v-1.7z" fill="#ffffff"/>',
  // Agriculture et alimentation : leaf / sprout
  AGR: '<path d="M18.8 5.2c-6.8-.1-11.6 2.8-12.6 8.3-.2 1.2-.2 2.3.1 3.3L4.4 18.7a.9.9 0 0 0 1.3 1.3l1.9-1.9c1 .3 2.1.3 3.3.1 5.5-1 8.4-5.8 8.3-12.6a.4.4 0 0 0-.4-.4zm-3.6 4.7l-5.7 5.7a.8.8 0 0 1-1.1-1.1l5.7-5.7a.8.8 0 0 1 1.1 1.1z" fill="#ffffff"/>',
  // Administration et services publics : classical columns building
  ADM: '<path d="M12 3.5l8.5 4.4v1.6h-17V7.9L12 3.5zM5.2 11h2.4v6.2H5.2V11zm5.6 0h2.4v6.2h-2.4V11zm5.6 0h2.4v6.2h-2.4V11zM3.5 18.6h17v1.9h-17v-1.9z" fill="#ffffff"/>',
  // Protection civile et urgences : shield with cross
  PRC: '<path d="M12 2.8l7.5 3.1v5.6c0 4.6-3.1 8.4-7.5 9.7-4.4-1.3-7.5-5.1-7.5-9.7V5.9L12 2.8z" fill="#ffffff" fill-opacity="0.24" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/><path d="M10.7 8.1h2.6v2.6h2.6v2.6h-2.6v2.6h-2.6v-2.6H8.1v-2.6h2.6V8.1z" fill="#ffffff"/>',
  // Logistique : isometric parcel cube
  LOG: '<path d="M12 3l8 4.4v9.2L12 21l-8-4.4V7.4L12 3zm0 2.1L6.6 8.1 12 11.1l5.4-3L12 5.1zm-6.1 4.6v5.8l5.2 2.9v-5.8L5.9 9.7zm12.2 0l-5.2 2.9v5.8l5.2-2.9V9.7z" fill="#ffffff"/>',
  // Finance et services numériques : rising bars + baseline
  FIN: '<path d="M4.5 18.5h15v1.8h-15v-1.8zm1.5-5.2h2.8v4H6v-4zm4.6-3.5h2.8v7.5h-2.8V9.8zm4.6-4h2.8v11.5h-2.8V5.8z" fill="#ffffff"/>',
};

const FALLBACK_INNER_SVG = '<circle cx="12" cy="12" r="4.2" fill="#ffffff"/>';

const dataUriCache = new Map<string, string>();

export function getSectorIconInnerSvg(sectorCode: string): string {
  return SECTOR_ICON_INNER_SVG[sectorCode.toUpperCase()] ?? FALLBACK_INNER_SVG;
}

/**
 * Generates and caches a crisp 64×64 SVG data URI representing a colored circle marker
 * containing the white vector pictogram for the given critical infrastructure sector.
 */
export function getSectorCircleMarkerDataUri(
  sectorCode: string,
  fillColor: string,
  strokeColor: string,
  strokeWidth: number,
): string {
  const key = `${sectorCode.toUpperCase()}|${fillColor}|${strokeColor}|${strokeWidth}`;
  const cached = dataUriCache.get(key);
  if (cached) return cached;

  const size = 64;
  const half = size / 2;
  const svgStrokeW = Math.max(2, strokeWidth * 2.1);
  const r = half - svgStrokeW / 2 - 1;
  const inner = getSectorIconInnerSvg(sectorCode);
  const innerSize = 34;
  const innerOffset = (size - innerSize) / 2;

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<circle cx="${half}" cy="${half}" r="${r}" fill="${fillColor}" stroke="${strokeColor}" stroke-width="${svgStrokeW}"/>` +
    `<svg x="${innerOffset}" y="${innerOffset}" width="${innerSize}" height="${innerSize}" viewBox="0 0 24 24">${inner}</svg>` +
    `</svg>`;

  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  dataUriCache.set(key, uri);
  return uri;
}
