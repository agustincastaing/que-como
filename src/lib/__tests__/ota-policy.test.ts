import { buildInfoLines, showsBuildDetail } from "@/lib/build-info";
import { CHECK_EVERY_MS, isMidTaskRoute, onForeground, RELOAD_AFTER_BACKGROUND_MS, type ForegroundInput } from "@/lib/ota-policy";

const NOW = 1_800_000_000_000;
const base: ForegroundInput = { now: NOW, lastCheckAt: NOW - 1000, backgroundedAt: null, updatePending: false, busyChecking: false, midTask: false, pathname: "/semana" };
const decide = (patch: Partial<ForegroundInput>) => onForeground({ ...base, ...patch });

describe("onForeground: checking", () => {
  it("checks at most every 30 minutes", () => {
    expect(decide({ lastCheckAt: NOW - CHECK_EVERY_MS + 1 })).toBe("none");
    expect(decide({ lastCheckAt: NOW - CHECK_EVERY_MS })).toBe("check");
    expect(decide({ lastCheckAt: null })).toBe("check");
  });

  it("doesn't start a second check while one runs", () => {
    expect(decide({ lastCheckAt: null, busyChecking: true })).toBe("none");
  });

  it("doesn't check again once an update is downloaded", () => {
    expect(decide({ lastCheckAt: null, updatePending: true })).toBe("none");
  });
});

describe("onForeground: reloading into a downloaded update", () => {
  const away = (ms: number) => NOW - ms;

  it("reloads after ten minutes or more in the background", () => {
    expect(decide({ updatePending: true, backgroundedAt: away(RELOAD_AFTER_BACKGROUND_MS) })).toBe("reload");
    expect(decide({ updatePending: true, backgroundedAt: away(3 * 3600_000) })).toBe("reload");
  });

  it("waits after a short trip away, or when the app only went inactive", () => {
    expect(decide({ updatePending: true, backgroundedAt: away(RELOAD_AFTER_BACKGROUND_MS - 1) })).toBe("none");
    expect(decide({ updatePending: true, backgroundedAt: null })).toBe("none");
  });

  it("never reloads while cooking", () => {
    expect(decide({ updatePending: true, backgroundedAt: away(RELOAD_AFTER_BACKGROUND_MS), midTask: true })).toBe("none");
  });

  it("never reloads during onboarding, the armando screen or a recipe", () => {
    for (const pathname of ["/empezar", "/armando", "/receta/milanesas-con-pure"]) {
      expect(decide({ updatePending: true, backgroundedAt: away(RELOAD_AFTER_BACKGROUND_MS), pathname })).toBe("none");
    }
  });

  it("reloads from the tabs and the bienvenida", () => {
    for (const pathname of ["/semana", "/compras", "/vos", "/"]) {
      expect(decide({ updatePending: true, backgroundedAt: away(RELOAD_AFTER_BACKGROUND_MS), pathname })).toBe("reload");
    }
  });
});

it("isMidTaskRoute matches whole segments only", () => {
  expect(isMidTaskRoute("/empezar")).toBe(true);
  expect(isMidTaskRoute("/receta/x")).toBe(true);
  expect(isMidTaskRoute("/lista")).toBe(true);
  expect(isMidTaskRoute("/recetario")).toBe(false);
  expect(isMidTaskRoute("/semana")).toBe(false);
});

describe("buildInfoLines", () => {
  const info = { version: "0.1.0", channel: "preview", runtimeVersion: "0.1.0", updateId: "1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d", isEmbeddedLaunch: false, updatesEnabled: true };

  it("shows version, channel, runtime and a short update id", () => {
    expect(buildInfoLines(info)).toEqual(["Qué Como 0.1.0", "Canal preview · runtime 0.1.0 · actualización 1a2b3c4d"]);
  });

  it("says when the bundle is the one in the binary", () => {
    expect(buildInfoLines({ ...info, isEmbeddedLaunch: true })[1]).toBe("Canal preview · runtime 0.1.0 · versión integrada");
  });

  it("says when updates are off (development)", () => {
    expect(buildInfoLines({ ...info, updatesEnabled: false, channel: null })).toEqual(["Qué Como 0.1.0", "Desarrollo · sin actualizaciones"]);
  });
});

describe("showsBuildDetail", () => {
  it("shows the technical line to testers: preview, a build without a channel, development", () => {
    expect(showsBuildDetail({ channel: "preview", updatesEnabled: true })).toBe(true);
    expect(showsBuildDetail({ channel: null, updatesEnabled: true })).toBe(true);
    expect(showsBuildDetail({ channel: null, updatesEnabled: false })).toBe(true);
  });

  it("hides it on production (a long-press in Vos brings it back)", () => {
    expect(showsBuildDetail({ channel: "production", updatesEnabled: true })).toBe(false);
  });
});
