import { mkdir, symlink, writeFile, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const target = process.argv[2];
if (!target) throw new Error("Usage: node scripts/prepare-dashboard-release-tool.mjs <new-tool-directory>");

// Keep the guard's relative import inside its own immutable release. The CLI
// entry appears only after both trusted files have been packaged.
await mkdir(target, { mode: 0o755 });
for (const file of ["dashboard-release/stage.mjs", "personal-assets/dashboard-release-files.mjs"]) {
  const bytes = await readFile(new URL("../ops/" + file, import.meta.url));
  await mkdir(join(target, dirname(file)), { mode: 0o755 });
  await writeFile(join(target, file), bytes, { flag: "wx", mode: 0o644 });
}
await symlink("dashboard-release/stage.mjs", join(target, "stage.mjs"));
