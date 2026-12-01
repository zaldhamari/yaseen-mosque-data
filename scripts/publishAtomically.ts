import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";

/** Stage in the destination directory so rename cannot cross filesystems.
 * Validation belongs before this boundary; readers see either complete edition. */
export async function publishAtomically(
  destination: string,
  content: string,
  io = { writeFile: fs.writeFile, rename: fs.rename, unlink: fs.unlink }
): Promise<void> {
  const staged = `${destination}.${randomUUID()}.tmp`;
  try {
    await io.writeFile(staged, content, { encoding: "utf8", flag: "wx" });
    await io.rename(staged, destination);
  } finally {
    await io.unlink(staged).catch(() => {});
  }
}
