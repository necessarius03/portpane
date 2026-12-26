// Process facts on Windows, read through the system's own functions.
// koffi calls them from TypeScript, so there is no native code to build.
import koffi from "koffi";

const QUERY_INFORMATION = 0x0400;
const QUERY_LIMITED_INFORMATION = 0x1000;
const VM_READ = 0x0010;
const TERMINATE = 0x0001;
const SNAPSHOT_PROCESSES = 0x2;

type Handle = unknown;
type Api = {
  openProcess(access: number, inherit: boolean, pid: number): Handle;
  closeHandle(handle: Handle): boolean;
  readMemory(handle: Handle, address: bigint, out: Buffer, size: number, got: null): boolean;
  processTimes(handle: Handle, created: Buffer, exited: Buffer, kernel: Buffer, user: Buffer): boolean;
  imageName(handle: Handle, flags: number, out: Buffer, size: Buffer): boolean;
  snapshot(flags: number, pid: number): Handle;
  first(snapshot: Handle, entry: Buffer): boolean;
  next(snapshot: Handle, entry: Buffer): boolean;
  query(handle: Handle, kind: number, out: Buffer, size: number, got: null): number;
  isAdmin(): boolean;
};

let cached: Api | undefined;

function api(): Api {
  if (cached) return cached;
  const kernel32 = koffi.load("kernel32.dll");
  const ntdll = koffi.load("ntdll.dll");
  const shell32 = koffi.load("shell32.dll");
  cached = {
    openProcess: kernel32.func("void * __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)"),
    closeHandle: kernel32.func("bool __stdcall CloseHandle(void *handle)"),
    readMemory: kernel32.func(
      "bool __stdcall ReadProcessMemory(void *handle, uintptr_t address, void *out, size_t size, void *got)",
    ),
    processTimes: kernel32.func(
      "bool __stdcall GetProcessTimes(void *handle, void *created, void *exited, void *kernel, void *user)",
    ),
    imageName: kernel32.func(
      "bool __stdcall QueryFullProcessImageNameW(void *handle, uint32_t flags, void *out, void *size)",
    ),
    snapshot: kernel32.func("void * __stdcall CreateToolhelp32Snapshot(uint32_t flags, uint32_t pid)"),
    first: kernel32.func("bool __stdcall Process32FirstW(void *snapshot, void *entry)"),
    next: kernel32.func("bool __stdcall Process32NextW(void *snapshot, void *entry)"),
    query: ntdll.func(
      "int32_t __stdcall NtQueryInformationProcess(void *handle, int kind, void *out, uint32_t size, void *got)",
    ),
    isAdmin: shell32.func("bool __stdcall IsUserAnAdmin()"),
  } as unknown as Api;
  return cached;
}

export const isElevated = (): boolean => api().isAdmin();

/** Every running process: its parent and its file name. */
export function processTable(): Map<number, { parent: number; name: string }> {
  // Offsets inside PROCESSENTRY32W on 64-bit Windows.
  const entry = Buffer.alloc(568);
  entry.writeUInt32LE(entry.length, 0);
  const table = new Map<number, { parent: number; name: string }>();
  const snapshot = api().snapshot(SNAPSHOT_PROCESSES, 0);
  try {
    for (let more = api().first(snapshot, entry); more; more = api().next(snapshot, entry)) {
      const text = entry.toString("utf16le", 44, 564);
      table.set(entry.readUInt32LE(8), { parent: entry.readUInt32LE(32), name: text.slice(0, text.indexOf("\0")) });
    }
  } finally {
    api().closeHandle(snapshot);
  }
  return table;
}

function withProcess<T>(pid: number, access: number, read: (handle: Handle) => T): T | null {
  const handle = api().openProcess(access, false, pid);
  if (!handle) return null; // Higher privilege, or already gone.
  try {
    return read(handle);
  } finally {
    api().closeHandle(handle);
  }
}

/** Whether we have the right to end a process. Does not end it. */
export const canTerminate = (pid: number): boolean => withProcess(pid, TERMINATE, () => true) ?? false;

export function startTime(pid: number): number | null {
  return withProcess(pid, QUERY_LIMITED_INFORMATION, (handle) => {
    const [created, a, b, c] = [Buffer.alloc(8), Buffer.alloc(8), Buffer.alloc(8), Buffer.alloc(8)];
    if (!api().processTimes(handle, created, a, b, c)) return null;
    // Windows counts 100-nanosecond steps from 1601.
    return Number(created.readBigUInt64LE(0) / 10_000n - 11_644_473_600_000n);
  });
}

export function imagePath(pid: number): string | null {
  return withProcess(pid, QUERY_LIMITED_INFORMATION, (handle) => {
    const out = Buffer.alloc(2048);
    const size = Buffer.alloc(4);
    size.writeUInt32LE(out.length / 2, 0);
    return api().imageName(handle, 0, out, size) ? out.toString("utf16le", 0, size.readUInt32LE(0) * 2) : null;
  });
}

/** Working folder and command line, which live in the process's own memory. */
export function launchInfo(pid: number): { cwd: string | null; commandLine: string | null } {
  const nothing = { cwd: null, commandLine: null };
  return (
    withProcess(pid, QUERY_INFORMATION | VM_READ, (handle) => {
      const read = (address: bigint, size: number): Buffer | null => {
        const out = Buffer.alloc(size);
        return size > 0 && api().readMemory(handle, address, out, size, null) ? out : null;
      };
      const unicodeString = (address: bigint): string | null => {
        const header = read(address, 16);
        return header ? (read(header.readBigUInt64LE(8), header.readUInt16LE(0))?.toString("utf16le") ?? null) : null;
      };
      const info = Buffer.alloc(48);
      if (api().query(handle, 0, info, info.length, null) !== 0) return nothing;
      // PEB, then RTL_USER_PROCESS_PARAMETERS, on 64-bit Windows.
      const parameters = read(info.readBigUInt64LE(8) + 0x20n, 8)?.readBigUInt64LE(0);
      if (!parameters) return nothing;
      return { cwd: unicodeString(parameters + 0x38n), commandLine: unicodeString(parameters + 0x70n) };
    }) ?? nothing
  );
}
