// Offline CLI workdir. No link, network call or implicit inclusion of later phases.
import { copyFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const files = [
  "20261224000100_foundation.sql",
  "20261224000200_admissions_and_terms.sql",
  "20261224000300_onboarding.sql",
  "20261224000400_account_settings.sql",
  "20261226000500_classes_batches_foundation.sql",
  "20261228000600_student_lifecycle.sql",
];
const end = process.argv[2];
if (!["00400", "00500", "00600"].includes(end))
  throw Error("Choose an approved cutoff of 00400, 00500 or 00600");
const root = mkdtempSync(join(tmpdir(), "mfd-review-"));
const dir = join(root, "supabase");
mkdirSync(join(dir, "migrations"), { recursive: true });
copyFileSync(
  new URL("../config.toml", import.meta.url),
  join(dir, "config.toml"),
);
for (const file of files) {
  copyFileSync(
    new URL("../migrations/" + file, import.meta.url),
    join(dir, "migrations", file),
  );
  if (file.split("_")[0].endsWith(end)) break;
}
console.log(root);
