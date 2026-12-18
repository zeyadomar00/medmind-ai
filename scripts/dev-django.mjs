/**
 * Runs the frontend against the Django API (port 3001), alongside the mock demo on 3000.
 *   npm run dev:django      (start Django first: backend → manage.py runserver 8000)
 */
import { spawn } from "node:child_process";

const env = {
  ...process.env,
  NEXT_PUBLIC_API_MODE: "django",
  NEXT_DIST_DIR: ".next-django", // separate build dir so it can run next to `npm run dev`
};
const child = spawn("npx", ["next", "dev", "-p", process.env.PORT ?? "3001"], { stdio: "inherit", env, shell: true });
child.on("exit", (code) => process.exit(code ?? 0));
