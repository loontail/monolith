fn main() {
    // Shown in app_info / About (no git or clock reads, so builds stay reproducible).
    println!("cargo:rustc-env=DARDANUS_TARGET={}", std::env::var("TARGET").unwrap_or_default());

    // tauri-build links its manifest into the binary only; the unit-test executables then
    // fail to load (STATUS_ENTRYPOINT_NOT_FOUND: comctl32 v6 is missing). Embed the same
    // manifest through the linker for every artifact instead.
    let msvc = std::env::var("CARGO_CFG_TARGET_ENV").is_ok_and(|v| v == "msvc");
    let mut windows = tauri_build::WindowsAttributes::new();
    if msvc {
        windows = tauri_build::WindowsAttributes::new_without_app_manifest();
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed=windows-app-manifest.xml");
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
    }
    if let Err(e) = tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)) {
        eprintln!("tauri-build failed: {e:#}");
        std::process::exit(1);
    }
}
