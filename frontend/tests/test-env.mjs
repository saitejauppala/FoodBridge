import { parseEnv } from "node:util";
import { readFileSync } from "node:fs";
// This fixture only works with verify-mysql.mjs --rehearse-synthetic on loopback.
export const env =
  process.env.FB_SYNTHETIC === "1"
    ? {
        REVIEWER_EMAIL: "reviewer@example.test",
        REVIEWER_PASSWORD: "LocalReviewerFeedback42!",
        DEMO_PASSWORD: "LocalDemoFeedback42!",
      }
    : parseEnv(readFileSync("../.env", "utf8"));
