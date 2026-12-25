use std::path::{Path, PathBuf};

fn main() {
    // Some Windows editions ("N") have no media parts. Loaded only when they are
    // used, or Anukri could not even start there (`media_parts` in core/sound.rs).
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        for dll in ["mf.dll", "mfplat.dll", "mfreadwrite.dll"] {
            println!("cargo:rustc-link-arg-bins=/DELAYLOAD:{dll}");
        }
        println!("cargo:rustc-link-arg-bins=delayimp.lib");
    }
    cpp_parts();
    tauri_build::build()
}

/// The parts of Microsoft's C++ that the voice pack and the engine need
/// (`CPP` in core/fetch.rs). Visual Studio has them to give along with a program.
fn cpp_parts() {
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let from = redist();
    if from.is_none() && cfg!(windows) {
        let why = "The C++ files to give along were not found. Install \"MSVC Build Tools\" with the Visual Studio Installer.";
        // Without them the voice pack and the engine do not start on every Windows.
        assert!(std::env::var("PROFILE").as_deref() != Ok("release"), "{why}");
        println!("cargo:warning={why}");
    }
    for dll in ["msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll", "vcomp140.dll"] {
        let bytes = from.as_ref().map(|d| std::fs::read(place(d, dll)).unwrap_or_else(|e| panic!("{dll}: {e}"))).unwrap_or_default();
        std::fs::write(out.join(dll), bytes).unwrap();
    }
    println!("cargo:rerun-if-changed=build.rs");
}

/// OpenMP has a folder of its own beside the others: Microsoft.VC145.CRT, Microsoft.VC145.OpenMP.
fn place(crt: &Path, dll: &str) -> PathBuf {
    let dir = if dll == "vcomp140.dll" { PathBuf::from(crt.to_string_lossy().replace(".CRT", ".OpenMP")) } else { crt.into() };
    dir.join(dll)
}

fn redist() -> Option<PathBuf> {
    let vswhere = Path::new(&std::env::var_os("ProgramFiles(x86)")?).join("Microsoft Visual Studio/Installer/vswhere.exe");
    let found = std::process::Command::new(vswhere).args(["-latest", "-products", "*", "-find", r"VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT\msvcp140.dll"]).output().ok()?;
    // The newest one is the last one.
    let path = String::from_utf8_lossy(&found.stdout).lines().last()?.trim().to_string();
    Path::new(&path).parent().map(Path::to_path_buf)
}
