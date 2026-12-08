// The build line at the bottom of Vos, so testers can say exactly what they
// run in a bug report. Pure: the caller reads expo-updates / expo-constants.

export interface BuildInfoInput {
  version: string | null | undefined;
  channel: string | null | undefined;
  runtimeVersion: string | null | undefined;
  updateId: string | null | undefined;
  isEmbeddedLaunch: boolean;
  /** expo-updates is on (false in development and in builds without updates). */
  updatesEnabled: boolean;
}

/** Two short lines: "Qué Como 0.1.0" and "Canal preview · runtime 0.1.0 · actualización 1a2b3c4d". */
export function buildInfoLines(i: BuildInfoInput): [string, string] {
  const title = `Qué Como${i.version ? ` ${i.version}` : ""}`;
  if (!i.updatesEnabled) return [title, "Desarrollo · sin actualizaciones"];
  const parts = [
    i.channel ? `Canal ${i.channel}` : "Sin canal",
    ...(i.runtimeVersion ? [`runtime ${i.runtimeVersion}`] : []),
    i.isEmbeddedLaunch || !i.updateId ? "versión integrada" : `actualización ${i.updateId.slice(0, 8)}`,
  ];
  return [title, parts.join(" · ")];
}

/**
 * Whether the technical line shows up front. Testers (preview, local builds, development) see it;
 * on the production channel it's noise ("runtime", "versión integrada"), so Vos keeps only the
 * version there and reveals the rest on a long-press, for a bug report.
 */
export function showsBuildDetail(i: Pick<BuildInfoInput, "channel" | "updatesEnabled">): boolean {
  return !(i.updatesEnabled && i.channel === "production");
}
