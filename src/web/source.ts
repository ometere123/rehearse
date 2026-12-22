export const SOURCE_LABELS = {
  local: 'LOCAL DETERMINISTIC · sandbox fixture',
  live: 'LIVE · this server journal',
  recorded: 'RECORDED · live agents',
  unknown: 'UNKNOWN SOURCE',
} as const;

export function sourceLabel(mode: unknown): string {
  if (mode === 'local-deterministic') return SOURCE_LABELS.local;
  if (mode === 'live') return SOURCE_LABELS.live;
  return SOURCE_LABELS.unknown;
}

/** A published bundle is a recording, even when its agents ran live at the time. */
export function recordedSourceLabel(mode: unknown): string {
  return mode === 'live' ? SOURCE_LABELS.recorded : sourceLabel(mode);
}
