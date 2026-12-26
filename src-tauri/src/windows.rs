//! What only Windows needs: exact start times, ending processes, admin rights.
use std::ptr::null_mut;
use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, WAIT_OBJECT_0};
use windows_sys::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
    TerminateProcess, WaitForSingleObject,
};
use windows_sys::Win32::UI::Shell::{IsUserAnAdmin, ShellExecuteW};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

/// Holds on to one exact process: while it is open, its PID is not given away.
struct Handle(HANDLE);

impl Drop for Handle {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

impl Handle {
    fn open(pid: u32, access: u32) -> Option<Self> {
        let handle = unsafe { OpenProcess(access, 0, pid) };
        (!handle.is_null()).then_some(Self(handle))
    }

    fn started_at(&self) -> Option<u64> {
        let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
        let (mut created, mut a, mut b, mut c) = (zero, zero, zero, zero);
        if unsafe { GetProcessTimes(self.0, &mut created, &mut a, &mut b, &mut c) } == 0 {
            return None;
        }
        // Windows counts 100-nanosecond steps from 1601.
        let steps = u64::from(created.dwHighDateTime) << 32 | u64::from(created.dwLowDateTime);
        (steps / 10_000).checked_sub(11_644_473_600_000)
    }

    fn wait(&self, ms: u32) -> bool {
        unsafe { WaitForSingleObject(self.0, ms) == WAIT_OBJECT_0 }
    }
}

pub fn started_at(pid: u32) -> Option<u64> {
    Handle::open(pid, PROCESS_QUERY_LIMITED_INFORMATION)?.started_at()
}

pub fn may_stop(pid: u32) -> bool {
    Handle::open(pid, PROCESS_TERMINATE).is_some()
}

/// Ends the given processes, each only if it still has the start time given.
/// Returns whether the first one is gone.
pub fn stop(tree: &[(u32, u64)]) -> bool {
    let access = PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE;
    let same = |(pid, started): &(u32, u64)| Handle::open(*pid, access).filter(|h| h.started_at() == Some(*started));
    let handles: Vec<Option<Handle>> = tree.iter().map(same).collect();
    for handle in handles.iter().flatten() {
        unsafe { TerminateProcess(handle.0, 1) };
    }
    handles.first().and_then(Option::as_ref).is_some_and(|main| main.wait(3000))
}

pub fn is_admin() -> bool {
    unsafe { IsUserAnAdmin() != 0 }
}

/// Starts another copy of this app as admin. False when the user declined.
pub fn start_as_admin() -> bool {
    let wide = |text: &std::ffi::OsStr| -> Vec<u16> {
        std::os::windows::ffi::OsStrExt::encode_wide(text).chain([0]).collect()
    };
    let Ok(program) = std::env::current_exe() else { return false };
    let arguments = wide(format!("{AFTER} {}", std::process::id()).as_ref());
    let (verb, program) = (wide("runas".as_ref()), wide(program.as_os_str()));
    let answer = unsafe {
        ShellExecuteW(null_mut(), verb.as_ptr(), program.as_ptr(), arguments.as_ptr(), std::ptr::null(), SW_SHOWNORMAL)
    };
    answer as isize > 32
}

const AFTER: &str = "--after";

/// The admin copy waits for the normal one to close, as only one may run.
pub fn wait_for_previous() {
    let pid = std::env::args().skip_while(|arg| arg != AFTER).nth(1).and_then(|pid| pid.parse().ok());
    if let Some(previous) = pid.and_then(|pid| Handle::open(pid, PROCESS_SYNCHRONIZE)) {
        previous.wait(10_000);
    }
}
