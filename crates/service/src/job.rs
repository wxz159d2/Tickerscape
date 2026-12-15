//! A Windows job object that ends its processes when its handle closes. The
//! system closes the handle however Tickerscape ends, including a crash.
#![allow(unsafe_code)] // Win32 FFI; every call is checked and documented below.

use std::io;
use std::os::windows::io::RawHandle;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};

pub struct Job(HANDLE);

// SAFETY: a job handle is valid from any thread and is closed only in `drop`.
unsafe impl Send for Job {}
// SAFETY: see above; no method changes the handle.
unsafe impl Sync for Job {}

impl Job {
    /// Puts a running process into a new job.
    pub fn holding(process: RawHandle) -> io::Result<Self> {
        // SAFETY: no name and default security, so the handle is not inherited.
        let job = Job(unsafe { CreateJobObjectW(None, None) }?);
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: `info` is the structure this information class expects, and
        // the length is its size.
        unsafe {
            SetInformationJobObject(
                job.0,
                JobObjectExtendedLimitInformation,
                std::ptr::from_ref(&info).cast(),
                size_of_val(&info) as u32,
            )
        }?;
        // SAFETY: the caller's child is alive, so its process handle is open.
        unsafe { AssignProcessToJobObject(job.0, HANDLE(process)) }?;
        Ok(job)
    }
}

impl Drop for Job {
    fn drop(&mut self) {
        // SAFETY: this is the only handle to the job and it is closed once.
        let _ = unsafe { CloseHandle(self.0) };
    }
}
