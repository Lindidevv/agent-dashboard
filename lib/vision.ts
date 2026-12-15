import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { dataDir } from "./tenant";

export const colors = ["peach", "mint", "sky", "lilac"] as const;
export type Vision = {
  id: string;
  title: string;
  why: string;
  color: (typeof colors)[number];
  reminder?: string;
  createdDay?: string;
  completed: string[];
};

const file = () => path.join(dataDir(), "vision.json");

export function readVision(): Vision[] {
  try {
    const items = JSON.parse(fs.readFileSync(file(), "utf8"));
    if (!Array.isArray(items)) throw new Error("Unreadable vision board");
    return items;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

// Web writes are synchronous. The runner only reads the last fully published board.
export function writeVision(items: Vision[]) {
  fs.mkdirSync(dataDir(), { recursive: true, mode: 0o700 });
  const tmp = file() + "." + randomUUID();
  try {
    fs.writeFileSync(tmp, JSON.stringify(items), { mode: 0o600 });
    fs.renameSync(tmp, file());
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
