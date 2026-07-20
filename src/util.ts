// Walk a key path and report where it breaks — used to produce actionable
// errors when YouTube changes their InnerTube response structure.
export function diagnoseJsonPath(data: any, path: string[]): string {
  let current = data;
  for (const key of path) {
    if (current == null || typeof current !== "object") {
      return `Path broken at '${key}': parent is ${current === null ? "null" : typeof current}`;
    }
    if (!(key in current)) {
      const available = Object.keys(current).slice(0, 10).join(", ");
      return `Key '${key}' not found. Available keys: [${available}]`;
    }
    current = current[key];
  }
  return "Path valid";
}

export function log(level: "info" | "warn" | "error", message: string, data?: unknown): void {
  // stdout carries the MCP protocol; all logging goes to stderr.
  const line = `[${new Date().toISOString()}] [${level.toUpperCase()}] ${message}`;
  if (data !== undefined) {
    console.error(line, JSON.stringify(data));
  } else {
    console.error(line);
  }
}

// ISO 8601 duration (PT1H23M45S) → seconds. Returns undefined if unparseable.
export function parseIsoDuration(iso: string | undefined): number | undefined {
  if (!iso) return undefined;
  const match = iso.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return undefined;
  const [, days, hours, minutes, seconds] = match;
  return (
    (Number(days) || 0) * 86400 +
    (Number(hours) || 0) * 3600 +
    (Number(minutes) || 0) * 60 +
    (Number(seconds) || 0)
  );
}

export function formatDuration(totalSeconds: number | undefined): string | undefined {
  if (totalSeconds === undefined) return undefined;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}
