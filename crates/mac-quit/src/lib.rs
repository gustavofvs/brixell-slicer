//! Lets the app ask before macOS quits it.
//!
//! Cmd+Q, Quit in the Dock and logging out all ask the application's delegate
//! `applicationShouldTerminate:`. The window library (tao) does not answer that
//! question, so macOS closed the app with unsaved work in it. This adds the answer.

/// From now on macOS quits the app only when `may_quit` says yes. When it says no,
/// the app is the one to ask the person, and to exit by itself afterwards.
///
/// Call it once, on the main thread, after the event loop started. Returns whether
/// it took effect; always `false` outside macOS, where the window's own close event
/// is enough.
pub fn ask_before_quit(may_quit: impl Fn() -> bool + Send + Sync + 'static) -> bool {
    #[cfg(target_os = "macos")]
    return macos::install(Box::new(may_quit));
    #[cfg(not(target_os = "macos"))]
    {
        drop(may_quit);
        false
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use objc2::ffi::class_addMethod;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{MainThreadMarker, class, msg_send, sel};
    use std::sync::OnceLock;

    static MAY_QUIT: OnceLock<Box<dyn Fn() -> bool + Send + Sync>> = OnceLock::new();

    /// `NSApplicationTerminateReply`.
    const CANCEL: usize = 0;
    const NOW: usize = 1;

    extern "C-unwind" fn should_terminate(_: &AnyObject, _: Sel, _: *mut AnyObject) -> usize {
        if MAY_QUIT.get().is_none_or(|may_quit| may_quit()) {
            NOW
        } else {
            CANCEL
        }
    }

    pub fn install(may_quit: Box<dyn Fn() -> bool + Send + Sync>) -> bool {
        if MainThreadMarker::new().is_none() || MAY_QUIT.set(may_quit).is_err() {
            return false;
        }
        // SAFETY: `sharedApplication` and `delegate` are called on the main thread, with the
        // types AppKit declares for them.
        let (app, delegate) = unsafe {
            let app: Option<Retained<AnyObject>> =
                msg_send![class!(NSApplication), sharedApplication];
            let Some(app) = app else { return false };
            let delegate: Option<Retained<AnyObject>> = msg_send![&*app, delegate];
            let Some(delegate) = delegate else {
                return false;
            };
            (app, delegate)
        };
        let class: *const AnyClass = delegate.class();
        // SAFETY: the function has the signature of the method (it takes the sender and returns
        // an NSUInteger), which is what the encoding "Q@:@" says and what `Imp` gets cast back to.
        let added = unsafe {
            let imp = std::mem::transmute::<
                extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) -> usize,
                Imp,
            >(should_terminate);
            class_addMethod(
                class.cast_mut(),
                sel!(applicationShouldTerminate:),
                imp,
                c"Q@:@".as_ptr(),
            )
        };
        if !added.as_bool() {
            return false;
        }
        // AppKit looks at what a delegate answers when it is set, so it is set again.
        // SAFETY: main thread, declared types, and `delegate` is held here in between.
        unsafe {
            let none: Option<&AnyObject> = None;
            let _: () = msg_send![&*app, setDelegate: none];
            let _: () = msg_send![&*app, setDelegate: &*delegate];
        }
        true
    }
}

#[cfg(test)]
mod tests {
    /// Tests run without an application to quit, and off the main thread.
    #[test]
    fn does_nothing_without_an_application() {
        assert!(!super::ask_before_quit(|| true));
    }
}
