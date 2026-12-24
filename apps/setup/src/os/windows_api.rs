//! The few calls to Windows that have no safe crate.
#![allow(unsafe_code)]

use std::os::windows::io::AsRawHandle;
use std::process::Child;
use std::ptr::null;
use windows_sys::Win32::Globalization::GetUserDefaultLocaleName;
use windows_sys::Win32::Security::Credentials::{
    CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredEnumerateW, CredFree,
};
use windows_sys::Win32::System::Threading::{GetProcessIoCounters, IO_COUNTERS};
use windows_sys::Win32::UI::Shell::{SHCNE_ASSOCCHANGED, SHCNF_IDLIST, SHChangeNotify};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    SPI_GETCLIENTAREAANIMATION, SystemParametersInfoW,
};

/// How much a program has written to disk so far.
pub fn bytes_written(child: &Child) -> u64 {
    let mut counters = IO_COUNTERS::default();
    // SAFETY: the handle belongs to `child`, alive here, and the struct is ours.
    let ok = unsafe { GetProcessIoCounters(child.as_raw_handle(), &mut counters) };
    if ok == 0 {
        0
    } else {
        counters.WriteTransferCount
    }
}

/// Makes Explorer read the file types again.
pub fn file_types_changed() {
    // SAFETY: this event takes no data, as null pointers say.
    unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED as i32, SHCNF_IDLIST, null(), null()) };
}

/// Language of the system, such as "pt-BR".
pub fn locale() -> String {
    let mut name = [0u16; 85];
    // SAFETY: the buffer has the length given, the largest a name can be.
    let len = unsafe { GetUserDefaultLocaleName(name.as_mut_ptr(), name.len() as i32) };
    String::from_utf16_lossy(&name[..(len.max(1) - 1) as usize])
}

/// "Show animations in Windows", in the accessibility settings.
pub fn animations() -> bool {
    let mut on = 1i32;
    // SAFETY: for this question Windows writes one BOOL to the pointer.
    let ok =
        unsafe { SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, (&raw mut on).cast(), 0) };
    ok == 0 || on != 0
}

/// Deletes the sign-ins the app keeps in the Credential Manager: the ones whose name ends so.
pub fn forget_passwords(ending: &str) {
    let mut count = 0;
    let mut list: *mut *mut CREDENTIALW = std::ptr::null_mut();
    // SAFETY: on success Windows gives `count` pointers to valid credentials with
    // names that end in zero; all are read before the list is freed, once.
    unsafe {
        if CredEnumerateW(null(), 0, &mut count, &mut list) == 0 {
            return;
        }
        for i in 0..count as usize {
            let name = (**list.add(i)).TargetName;
            if name.is_null() {
                continue;
            }
            let len = (0..).take_while(|n| *name.add(*n) != 0).count();
            let text = String::from_utf16_lossy(std::slice::from_raw_parts(name, len));
            if text.ends_with(ending) {
                CredDeleteW(name, CRED_TYPE_GENERIC, 0);
            }
        }
        CredFree(list.cast());
    }
}
