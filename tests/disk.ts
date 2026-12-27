import type { Disk } from "../src/files";

/** A disk in memory that can fail in the ways that real ones do. */
export class MemoryDisk implements Disk {
  files = new Map<string, string>();
  folders = new Set<string>();
  unreadable = new Set<string>();
  /** Stops after so many characters of the next write, as if the app was closed or the disk is full. */
  breakAfter: number | null = null;
  writes: string[] = [];

  exists = async (p: string) => this.files.has(p) || this.folders.has(p);
  list = async (folder: string) => ({ files: [...this.files.keys()].filter((p) => p.slice(0, p.lastIndexOf("/")) === folder) });
  read = async (p: string) => {
    if (this.unreadable.has(p)) throw new Error("EIO");
    if (!this.files.has(p)) throw new Error("ENOENT");
    return this.files.get(p)!;
  };
  write = async (p: string, data: string) => {
    if (this.files.has(p)) throw new Error(`Overwrote ${p}`); // never needed, so always wrong
    if (!this.folders.has(p.slice(0, p.lastIndexOf("/")))) throw new Error("No folder");
    this.put(p, data);
  };
  append = async (p: string, data: string) => this.put(p, data);
  mkdir = async (p: string) => void this.folders.add(p);

  private put(p: string, data: string): void {
    this.writes.push(p);
    const broken = this.breakAfter !== null;
    this.files.set(p, (this.files.get(p) ?? "") + (broken ? data.slice(0, this.breakAfter!) : data));
    this.breakAfter = null;
    if (broken) throw new Error("ENOSPC");
  }
}
