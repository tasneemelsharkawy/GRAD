import type { Router } from "express";
import { z } from "zod";
import { MOUNTS } from "../app.js";
import { authenticate } from "../middleware/auth.middleware.js";
import { requireVerifiedTherapist } from "../middleware/therapist.middleware.js";
import { authenticateVr } from "../routes/vr.routes.js";
import { ENDPOINTS } from "./endpoints.js";

/*
 * The API description. Method, path and permission are read from the running app and the request rules from the Zod
 * schemas the routes use, so those can't be described wrongly. Summary, answer and error codes come from endpoints.ts;
 * the API tests compare every real answer with them (tests/spec-check.ts).
 */
type Access = { permission?: string; roles?: readonly string[] };
export type Route = { method: string; path: string; signedIn: boolean; headset: boolean; verified: boolean } & Access;
type Layer = { handle: ((...args: never[]) => unknown) & { access?: Access; stack?: Layer[] }; route?: { path: string; methods: Record<string, boolean>; stack: Layer[] }; match(path: string): boolean; path?: string };

/** Routers inside routers: Express keeps only a matcher, so the possible names are tried. */
const NESTED = ["/therapist", "/patient"];

function collect(router: Router, prefix: string, inherited: Omit<Route, "method" | "path">, out: Route[]) {
  let access = inherited;
  const apply = (from: typeof access, handle: Layer["handle"]) => ({
    ...from, ...handle.access,
    signedIn: from.signedIn || handle === (authenticate as unknown), headset: from.headset || handle === (authenticateVr as unknown), verified: from.verified || handle === (requireVerifiedTherapist as unknown),
  });
  for (const layer of (router as unknown as { stack: Layer[] }).stack) {
    if (layer.route) {
      const own = layer.route.stack.reduce((a, l) => apply(a, l.handle), access);
      for (const method of Object.keys(layer.route.methods)) out.push({ ...own, method: method.toUpperCase(), path: `${prefix}${layer.route.path === "/" ? "" : layer.route.path}` });
    } else if (layer.handle.stack) {
      const name = NESTED.find((n) => layer.match(`${n}/x`));
      if (!name) throw new Error(`A router inside ${prefix} has a name that src/api/openapi.ts doesn't know. Add it to NESTED.`);
      collect(layer.handle as unknown as Router, prefix + name, access, out);
    } else access = apply(access, layer.handle); // router.use(...) counts for every route after it
  }
  return out;
}

export const appRoutes = (): Route[] => {
  const none = { signedIn: false, headset: false, verified: false };
  return [{ ...none, method: "GET", path: "/health" }, { ...none, method: "GET", path: "/ready" }, ...MOUNTS.flatMap(([prefix, router]) => collect(router, prefix, none, []))];
};
export const keyOf = (r: { method: string; path: string }) => `${r.method} ${r.path}`;

/** Codes any route of this kind can answer with, on top of its own. */
export function commonErrors(r: Route) {
  const errors: Record<string, string> = { INTERNAL_ERROR: "500", HTTPS_REQUIRED: "403", BAD_REQUEST: "400" };
  if (r.path.startsWith("/api/")) errors.RATE_LIMITED = "429";
  if (r.path !== "/health" && r.method !== "GET") Object.assign(errors, { BAD_JSON: "400", TOO_LARGE: "413", UNSUPPORTED_FORMAT: "415", ...(r.method !== "DELETE" ? { VALIDATION_ERROR: "400" } : {}) });
  if (r.path.includes("/:")) errors.NOT_FOUND = "404";
  if (r.signedIn) Object.assign(errors, { UNAUTHENTICATED: "401", ACCOUNT_SUSPENDED: "403", TWO_FACTOR_SETUP_REQUIRED: "403", EMAIL_NOT_VERIFIED: "403" });
  if (r.roles) errors.FORBIDDEN = "403";
  if (r.verified) errors.THERAPIST_NOT_VERIFIED = "403";
  if (r.headset) Object.assign(errors, { UNAUTHENTICATED: "401", VR_SESSION_ENDED: "401" });
  return errors;
}

/** The answer of the running server as JSON: dates are text there. */
const jsonSchema = (schema: z.ZodType, io: "input" | "output") => {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { io, unrepresentable: "any" }) as Record<string, unknown>;
  return rest;
};

export function openApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of appRoutes()) {
    const e = ENDPOINTS[keyOf(r)];
    if (!e) throw new Error(`${keyOf(r)} is not described in src/api/endpoints.ts`);
    const byStatus = new Map<string, string[]>();
    for (const [code, status] of Object.entries({ ...commonErrors(r), ...e.errors })) byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
    const query = e.query ? (jsonSchema(e.query, "input") as { properties?: Record<string, unknown>; required?: string[] }) : null;
    (paths[r.path.replace(/:(\w+)/g, "{$1}")] ??= {})[r.method.toLowerCase()] = {
      summary: e.summary,
      "x-access": access(r),
      ...(r.permission ? { "x-permission": r.permission } : {}),
      security: r.headset ? [{ headsetToken: [] }] : r.signedIn ? [{ sessionCookie: [] }] : [],
      parameters: [
        ...[...r.path.matchAll(/:(\w+)/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: m[1] === "slug" || m[1] === "key" ? { type: "string" } : m[1] === "decision" ? { enum: ["approve", "modify", "reject"] } : { type: "string", format: "uuid" } })),
        ...Object.entries(query?.properties ?? {}).map(([name, schema]) => ({ name, in: "query", required: query?.required?.includes(name) ?? false, schema })),
      ],
      ...(e.body ? { requestBody: { content: { "application/json": { schema: jsonSchema(e.body, "input") } } } } : {}),
      responses: {
        [e.status ?? 200]: { description: "Success", content: { [e.type ?? "application/json"]: { schema: e.type ? { type: "string" } : jsonSchema(e.answer, "output") } } },
        ...Object.fromEntries([...byStatus].sort().map(([status, codes]) => [status, { description: codes.sort().join(", "), content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } }])),
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "MindScene API", version: "1.0.0", description: "Generated by `npm run api:write` in Backend. Do not edit: change src/api/endpoints.ts or the route." },
    paths,
    components: {
      schemas: { Error: { type: "object", required: ["message"], properties: { message: { type: "string" }, code: { type: "string" }, errors: { type: "array", items: { type: "object", properties: { path: { type: "string" }, message: { type: "string" } } } } } } },
      securitySchemes: { sessionCookie: { type: "apiKey", in: "cookie", name: "mw_session" }, headsetToken: { type: "http", scheme: "bearer" } },
    },
  };
}

export const access = (r: Route) => r.headset ? "paired headset" : r.roles ? `${r.verified ? "verified " : ""}${r.roles.map((x) => x.toLowerCase()).join(", ")}` : r.signedIn ? "signed in" : "public";

/** docs/API.md: the same list for people. */
export function apiPage() {
  const groups = new Map<string, Route[]>();
  for (const r of appRoutes()) {
    const group = ENDPOINTS[keyOf(r)]?.group ?? "?";
    groups.set(group, [...(groups.get(group) ?? []), r]);
  }
  const cell = (text: string) => text.replace(/\|/g, "\\|");
  const fields = (schema: z.ZodType | undefined) => {
    if (!schema) return "";
    const { properties = {}, required = [] } = jsonSchema(schema, "input") as { properties?: Record<string, unknown>; required?: string[] };
    return Object.keys(properties).map((k) => `\`${k}${required.includes(k) ? "" : "?"}\``).join(", ");
  };
  return `# MindScene API reference

Generated by \`npm run api:write\` in \`Backend\`. Do not edit this page: change \`src/api/endpoints.ts\` or the route.
\`openapi.json\` next to it has the exact request rules and answers, and can be opened in any OpenAPI viewer.

JSON in and out. Errors look like \`{ "message": "...", "code": "MACHINE_CODE", "errors"?: [{ "path", "message" }] }\`.
A \`?\` marks an optional field.

**Signing in** sets an httpOnly, SameSite=Lax cookie (\`mw_session\`). The token is never in an answer and never in browser
storage. The **headset** uses its own Bearer token, which works for one session only (see \`VR_INTEGRATION.md\`).

"Verified therapist" means an administrator approved the therapist's profile. Besides the role, every route that touches
patient data checks that the record belongs to the caller, and for therapists that the patient still gives them access. When
it doesn't, the answer is 404, so nobody can find out that a record exists.

**Errors every route can give:** \`INTERNAL_ERROR\` (500), \`HTTPS_REQUIRED\` (403), \`RATE_LIMITED\` (429; the limits are in
\`THREAT_MODEL.md\`, and stopping a session is never limited). With a body: \`VALIDATION_ERROR\`,
\`BAD_JSON\` (400), \`TOO_LARGE\` (413). With an id in the path: \`NOT_FOUND\` (404). Signed in: \`UNAUTHENTICATED\` (401),
\`ACCOUNT_SUSPENDED\`, \`TWO_FACTOR_SETUP_REQUIRED\` (403). With a role: \`FORBIDDEN\` (403); verified therapist:
\`THERAPIST_NOT_VERIFIED\` (403). Headset: \`UNAUTHENTICATED\`, \`VR_SESSION_ENDED\` (401). The table lists what comes on top.
${[...groups].map(([group, routes]) => `
## ${group}
| Method | Path | Who | Permission | Purpose | Sends | Own errors |
|---|---|---|---|---|---|---|
${routes.map((r) => { const e = ENDPOINTS[keyOf(r)]!; return `| ${r.method} | \`${r.path}\` | ${access(r)} | ${r.permission ? `\`${r.permission}\`` : ""} | ${cell(e.summary)} | ${fields(e.body) || (e.query ? `query: ${fields(e.query)}` : "")} | ${Object.entries(e.errors ?? {}).map(([c, s]) => `\`${c}\` ${s}`).join(", ")} |`; }).join("\n")}
`).join("")}`;
}
