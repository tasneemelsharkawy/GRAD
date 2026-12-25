/*
 * Loaded before the API tests (--import): compares every answer they get with src/api/endpoints.ts, so the description
 * can't drift from what the server really does. An error code or an answer field that isn't listed fails the test.
 */
import type { Endpoint } from "../src/api/endpoints.js";

// The tests are faster than any person. tests/limits.test.ts sets its own limits.
for (const name of ["ADDRESS", "USER", "USER_WRITES", "REGISTER", "MAILBOX"]) process.env[`RATE_LIMIT_${name}`] ??= "1000000";
const realFetch = globalThis.fetch;
type Checked = { method: string; pattern: RegExp; key: string; endpoint: Endpoint; codes: Record<string, string> };
let table: Promise<Checked[]> | undefined;
const load = async (): Promise<Checked[]> => {
  const { appRoutes, commonErrors, keyOf } = await import("../src/api/openapi.js");
  const { ENDPOINTS } = await import("../src/api/endpoints.js");
  return appRoutes().map((r) => ({
    method: r.method, key: keyOf(r), endpoint: ENDPOINTS[keyOf(r)]!, codes: { ...commonErrors(r), ...ENDPOINTS[keyOf(r)]?.errors },
    pattern: new RegExp(`^${r.path.replace(/:\w+/g, "[^/]+")}/?$`),
    // Fixed names win over ids: /requests/x before /:patientId.
  })).sort((a, b) => a.pattern.source.split("[^/]+").length - b.pattern.source.split("[^/]+").length);
};

globalThis.fetch = async (input, init) => {
  const response = await realFetch(input, init);
  const url = new URL(String(input));
  if (url.hostname !== "127.0.0.1" || !process.env.TEST_DATABASE_URL) return response;
  const route = (await (table ??= load())).find((r) => r.method === (init?.method ?? "GET") && r.pattern.test(url.pathname));
  if (!route || !response.headers.get("content-type")?.includes("json")) return response;
  const body = await response.clone().json();
  if (response.ok) {
    const result = route.endpoint.answer.safeParse(body);
    if (!result.success) throw new Error(`The answer of ${route.key} doesn't match src/api/endpoints.ts: ${JSON.stringify(result.error.issues).slice(0, 1500)}`);
    if (response.status !== (route.endpoint.status ?? 200) && response.status !== 200) throw new Error(`${route.key} answered ${response.status}`);
  } else if (body.code && route.codes[body.code] !== String(response.status)) throw new Error(`${route.key} answered ${body.code} (${response.status}), which src/api/endpoints.ts doesn't list`);
  return response;
};
