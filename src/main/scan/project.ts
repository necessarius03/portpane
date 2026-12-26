// From a working folder to the project it belongs to.
import { readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const MARKERS = new Set(["package.json", "Cargo.toml", "go.mod", "pyproject.toml", ".git"]);
const isMarker = (name: string) => MARKERS.has(name) || /\.(csproj|slnx?)$/i.test(name);

// Installed programs often ship a package.json too, but they are not projects.
const INSTALLED = process.platform === "win32"
  ? /\\(Program Files( \(x86\))?|Windows|ProgramData|AppData\\(Local|Roaming)\\(?!Temp\\))/i
  : /^\/(Applications|Library|System|usr|opt|snap|nix)\/|\/Library\/(Application Support|Caches)\//;

export function findProject(folder: string | null, home = os.homedir()): { name: string; folder: string } | null {
  if (!folder || INSTALLED.test(folder + path.sep)) return null;
  let dir = path.resolve(folder);
  // A marker in the home folder or a drive root would claim everything below it.
  while (dir !== path.dirname(dir) && dir !== path.resolve(home)) {
    try {
      if (readdirSync(dir).some(isMarker)) return { name: path.basename(dir), folder: dir };
    } catch {
      // Unreadable or deleted: try the folder above.
    }
    dir = path.dirname(dir);
  }
  return null;
}
