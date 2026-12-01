fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["host_flush_result", "selftest_secret"])),
    )
    .expect("tauri build");
}
