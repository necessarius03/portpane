// Reads another process's working directory on Windows, which no built-in
// command reports. The path lives in the target's process parameters block.
import koffi from "koffi";

const PROCESS_QUERY_INFORMATION = 0x0400;
const PROCESS_VM_READ = 0x0010;
// Offsets in the 64-bit PEB and RTL_USER_PROCESS_PARAMETERS.
const PEB_PROCESS_PARAMETERS = 0x20n;
const PARAMS_CURRENT_DIRECTORY = 0x38n;

type Native = {
  open: (access: number, inherit: boolean, pid: number) => unknown;
  close: (handle: unknown) => boolean;
  read: (handle: unknown, address: bigint, out: Buffer, size: number, got: null) => boolean;
  query: (handle: unknown, kind: number, out: Buffer, size: number, got: null) => number;
};

let native: Native | undefined;

function load(): Native {
  if (native) return native;
  const kernel32 = koffi.load("kernel32.dll");
  const ntdll = koffi.load("ntdll.dll");
  native = {
    open: kernel32.func("void * __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)"),
    close: kernel32.func("bool __stdcall CloseHandle(void *handle)"),
    read: kernel32.func(
      "bool __stdcall ReadProcessMemory(void *handle, uintptr_t address, void *out, size_t size, void *got)",
    ),
    query: ntdll.func(
      "int32_t __stdcall NtQueryInformationProcess(void *handle, int kind, void *out, uint32_t size, void *got)",
    ),
  } as Native;
  return native;
}

export function windowsCwd(pid: number): string | null {
  const api = load();
  const handle = api.open(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, pid);
  if (!handle) return null; // Higher privilege, or already gone.
  try {
    const readBytes = (address: bigint, size: number): Buffer | null => {
      const out = Buffer.alloc(size);
      return api.read(handle, address, out, size, null) ? out : null;
    };
    const info = Buffer.alloc(48);
    if (api.query(handle, 0, info, info.length, null) !== 0) return null;
    const peb = info.readBigUInt64LE(8);
    const params = readBytes(peb + PEB_PROCESS_PARAMETERS, 8)?.readBigUInt64LE(0);
    if (!params) return null;
    const unicodeString = readBytes(params + PARAMS_CURRENT_DIRECTORY, 16);
    if (!unicodeString) return null;
    const text = readBytes(unicodeString.readBigUInt64LE(8), unicodeString.readUInt16LE(0));
    return text ? text.toString("utf16le") : null;
  } finally {
    api.close(handle);
  }
}
