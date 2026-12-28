export type HealthStatus =
  | { status: "ok"; database: "ok" }
  | { status: "error"; database: "unavailable" };
