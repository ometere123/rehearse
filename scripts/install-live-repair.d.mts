export interface Release { version: string; url: string; sha256: string }
export const TIRION: Release;
export function skipReason(env: NodeJS.ProcessEnv, platform?: string, arch?: string): string | undefined;
export function sha256File(path: string): Promise<string>;
export function installTirion(home: string, release?: Release, request?: (url: string) => Promise<Response>): Promise<string>;
