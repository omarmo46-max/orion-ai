/**
 * Older deployments used the prefixes `INSTINCT_` and then `ORION_` for every setting. The prefix is now `RAFEEQ_`.
 * Call this once at process start (the server and the CLI do) so an environment file written before
 * the renames keeps working. A value set under the new name always wins.
 */
const LEGACY_PREFIXES = ["ORION_", "INSTINCT_"];
const PREFIX = "RAFEEQ_";

export function applyLegacyEnv(env: NodeJS.ProcessEnv): string[] {
  const migrated: string[] = [];
  for (const key of Object.keys(env)) {
    const legacy = LEGACY_PREFIXES.find((p) => key.startsWith(p));
    if (!legacy) continue;
    const next = PREFIX + key.slice(legacy.length);
    if (env[next] === undefined && env[key] !== undefined) {
      env[next] = env[key];
      migrated.push(key);
    }
  }
  return migrated;
}
