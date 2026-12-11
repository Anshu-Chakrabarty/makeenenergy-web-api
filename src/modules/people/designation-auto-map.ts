/**
 * Suggest portal role name(s) for a KEKA designation that has no map row yet.
 * Exact / normalised role-name match wins; then known aliases from seed + live KEKA titles.
 */

function normalize(label: string): string {
  return label
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[—–−-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lowercased KEKA designation → portal role name(s) to attach. */
const ALIASES: Readonly<Record<string, readonly string[]>> = {
  'accounts executive': ['Accounts Officer'],
  'sr. o&m officer': ['Sr. Operations and Maintenance Officer'],
  'sr. operations & maintenance officer': ['Sr. Operations and Maintenance Officer'],
  'sr. operations and maintenance officer': ['Sr. Operations and Maintenance Officer'],
  'sr. maintenance officer': ['Maintenance Officer'],
  'sr. safety officer': ['Safety Officer'],
  'assistant plant manager': ['Dy Plant Incharge'],
  'asst manager — hsse': ['Asst Manager HSSE', 'Safety Officer'],
  'asst manager - hsse': ['Asst Manager HSSE', 'Safety Officer'],
  'asst manager hsse': ['Asst Manager HSSE'],
  'asstant manager hsse': ['Asst Manager HSSE'],
  'head — qhse': ['QHSE Head'],
  'head - qhse': ['QHSE Head'],
  'head qhse': ['QHSE Head'],
  'zonal manager — south': ['Zonal Manager'],
  'zonal manager — north': ['Zonal Manager'],
  'zonal manager - south': ['Zonal Manager'],
  'zonal manager - north': ['Zonal Manager'],
  'general manager — operations': ['Management'],
  'general manager - operations': ['Management'],
  'fm co-ordinator': ['FM Co-ordinator'],
  'fm coordinator': ['FM Co-ordinator'],
  'office assistant': ['Staff'],
  'staff head': ['Staff'],
};

export function suggestedRoleNames(
  designation: string,
  roleNames: readonly string[],
): string[] {
  const rolesByNorm = new Map(roleNames.map((n) => [normalize(n), n]));
  const exact = rolesByNorm.get(normalize(designation));
  if (exact) return [exact];

  const alias = ALIASES[designation.toLowerCase()] ?? ALIASES[normalize(designation)];
  if (alias) {
    const resolved = alias
      .map((name) => rolesByNorm.get(normalize(name)))
      .filter((n): n is string => n !== undefined);
    if (resolved.length > 0) return [...new Set(resolved)];
  }

  const stripped = normalize(designation).replace(/^(sr\.?|senior)\s+/, '');
  if (stripped !== normalize(designation)) {
    const senior = rolesByNorm.get(stripped);
    if (senior) return [senior];
  }

  return [];
}
