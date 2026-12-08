// End to end over real HTTP: the client sends to a local server (standing in for
// api.mixpanel.com, via EXPO_PUBLIC_MIXPANEL_API_HOST's config) and the server
// sees what Mixpanel's /track and /engage take: a POST with a JSON array body.

import { createServer, type IncomingMessage, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { flushAnalytics, initAnalytics, resetAnalyticsForTests, setUserProps, trackRaw } from "../client";

interface Seen {
  method: string;
  path: string;
  contentType: string | undefined;
  body: unknown;
}

/**
 * React Native's jest setup replaces `fetch` with a polyfill that needs XMLHttpRequest. On the phone it is
 * the native one; here a minimal fetch over node:http stands in, so the bytes really cross a socket.
 */
function nodeFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return new Promise<{ status: number; text: () => Promise<string> }>((resolve, reject) => {
    const req = request(url, { method: init.method ?? "GET", headers: init.headers }, (res) => {
      read(res).then((text) => resolve({ status: res.statusCode ?? 0, text: () => Promise.resolve(text) }));
    });
    req.on("error", reject);
    if (init.body) req.write(init.body);
    req.end();
  });
}

let server: Server;
let host = "";
const seen: Seen[] = [];

function read(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
  });
}

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const raw = await read(req);
    seen.push({ method: req.method ?? "", path: req.url ?? "", contentType: req.headers["content-type"], body: JSON.parse(raw) });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: 1, error: null }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  (globalThis as { fetch: unknown }).fetch = nodeFetch;
  host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  resetAnalyticsForTests();
  await new Promise<void>((r) => server.close(() => r()));
});

it("posts the events and the profile as Mixpanel expects them", async () => {
  resetAnalyticsForTests({ token: "test-token", apiHost: host, send: true, log: false });
  await initAnalytics();
  trackRaw("Meal Swapped", { from_recipe: "a", to_recipe: "b", day: 2, meal: "cena", source: "row" });
  setUserProps({ adults: 2, kids: 1 });
  await flushAnalytics();

  const track = seen.find((s) => s.path.startsWith("/track"))!;
  expect(track).toMatchObject({ method: "POST", path: "/track?ip=0&verbose=1", contentType: "application/json" });
  const [event] = track.body as { event: string; properties: Record<string, unknown> }[];
  expect(event.event).toBe("Meal Swapped");
  expect(event.properties).toMatchObject({ token: "test-token", from_recipe: "a", to_recipe: "b", day: 2, meal: "cena", source: "row" });
  expect(event.properties.distinct_id).toMatch(/^[0-9a-f-]{36}$/);
  expect(event.properties.$insert_id).toMatch(/^[0-9a-f-]{36}$/);
  expect(typeof event.properties.time).toBe("number");

  const engage = seen.filter((s) => s.path.startsWith("/engage"));
  expect(engage[0]).toMatchObject({ method: "POST", path: "/engage?ip=0&verbose=1", contentType: "application/json" });
  const ops = engage.flatMap((s) => s.body as Record<string, unknown>[]);
  expect(ops).toEqual(
    expect.arrayContaining([
      { $token: "test-token", $distinct_id: event.properties.distinct_id, $set_once: { first_seen: expect.any(String) } },
      { $token: "test-token", $distinct_id: event.properties.distinct_id, $set: { adults: 2, kids: 1 } },
    ]),
  );
});
