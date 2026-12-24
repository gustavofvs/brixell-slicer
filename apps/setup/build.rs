//! Gives the Windows program the Brixell icon, its name and the visual manifest.
fn main() {
    println!("cargo:rerun-if-changed=../desktop/src-tauri/icons/icon.ico");
    #[cfg(windows)]
    {
        let mut res = winresource::WindowsResource::new();
        res.set_icon("../desktop/src-tauri/icons/icon.ico")
            .set("ProductName", "Brixell Slicer")
            .set("FileDescription", "Brixell Slicer Setup")
            .set("LegalCopyright", "AGPL-3.0")
            .set_manifest(include_str!("windows.manifest"));
        if let Err(err) = res.compile() {
            panic!("could not add the icon: {err}");
        }
    }
}
