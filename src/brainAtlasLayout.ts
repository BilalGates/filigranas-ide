/** Sectores con anillos separados: cada nodo conserva su área de pulsación. */
export function atlasRadius(maxSector: number) {
  let remaining = maxSector, ring = 110;
  while (remaining > 0) {
    remaining -= Math.max(1, Math.floor(ring * .86 * (54 * Math.PI / 180) / 34));
    if (remaining > 0) ring += 36;
  }
  return Math.max(280, Math.ceil(ring / .85));
}
export function sectorPositions(count: number, angle: number, radius: number) {
  const positions: { ang: number; r: number }[] = [];
  for (let ring = 110; positions.length < count; ring += 36) {
    const slots = Math.max(1, Math.floor(ring * .86 * (54 * Math.PI / 180) / 34));
    const n = Math.min(slots, count - positions.length);
    for (let i = 0; i < n; i++) positions.push({ ang: angle + (n > 1 ? (i / (n - 1) - .5) * 54 : 0), r: ring / radius });
  }
  return positions;
}

/** Distribución uniforme por toda la carta, dejando libre el centro. */
export function mapPositions(count: number) {
  const radius = Math.max(280, Math.ceil(Math.sqrt(count) * 28));
  return { radius, positions: Array.from({ length: count }, (_, i) => ({
    ang: i * 137.507764 - 90,
    r: Math.sqrt(80 * 80 + ((i + .5) / Math.max(1, count)) * ((radius * .86) ** 2 - 80 * 80)) / radius,
  })) };
}
