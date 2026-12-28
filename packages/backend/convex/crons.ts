import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
crons.interval(
  "Visual capture cleanup",
  { hours: 1 },
  internal.visualCaptureMaintenance.run,
  {},
);
crons.interval(
  "MCP retention",
  { hours: 1 },
  internal.mcpMaintenance.cleanupExpired,
  {},
);
export default crons;
