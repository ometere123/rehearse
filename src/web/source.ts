export const SOURCE_LABELS = {
  local: 'LOCAL DETERMINISTIC · sandbox fixture',
  live: 'LIVE · this server journal',
  unknown: 'UNKNOWN SOURCE',
} as const;

export function sourceLabel(mode: unknown): string {
  if (mode === 'local-deterministic') return SOURCE_LABELS.local;
  if (mode === 'live') return SOURCE_LABELS.live;
  return SOURCE_LABELS.unknown;
}
