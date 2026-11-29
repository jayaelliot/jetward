import { Hono } from "hono";
import type { Env } from "./env.ts";
import type { Db } from "./lib/db.ts";

export interface SessionUser {
  id: string;
  firstName: string;
  email: string | null;
  role: "owner" | "member";
  sessionId: string;
}

export type AppEnv = {
  Bindings: Env;
  Variables: { db: Db; user: SessionUser | null };
};

export const newApp = () => new Hono<AppEnv>();
