//! Getting the programs and models that Anukri does not bring with it: the
//! voice pack (`voice.rs`) and Anukri's own engine (`engine.rs`).
//!
//! Every file has a fixed address and a fixed SHA-256. A file that does not
//! match is thrown away, so nothing runs that is not exactly what was tested.

use crate::core::sound::STOPPED;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::time::Duration;

/// One file to get.
pub struct Part {
    pub file: &'static str,
    pub from: &'static str,
    pub bytes: u64,
    pub sha256: &'static str,
}

impl Part {
    /// It is in this folder, whole.
    pub fn here(&self, dir: &Path) -> bool {
        std::fs::metadata(dir.join(self.file)).is_ok_and(|m| m.len() == self.bytes)
    }
    /// Where it stands while it comes in.
    fn coming(&self, dir: &Path) -> PathBuf {
        dir.join(self.file).with_extension("part")
    }
    /// Bytes that came in before a stop.
    pub fn begun(&self, dir: &Path) -> u64 {
        size_of(&self.coming(dir)).min(self.bytes)
    }
    /// While the app is being built, a check can point this at a server on this
    /// computer instead.
    fn address(&self) -> String {
        #[cfg(debug_assertions)]
        if let Ok(base) = std::env::var("ANUKRI_FILES_FROM") {
            return format!("{}{}", base, self.file);
        }
        format!("{}{}", self.from, self.file)
    }
}

fn size_of(path: &Path) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

pub fn no_room(e: std::io::Error) -> String {
    format!("The files could not be saved. Is there enough free space on the disk? ({})", e)
}

/// Get a file into a folder and check it. Goes on where it stopped the last
/// time. `tell` hears how many bytes are here.
pub async fn get(p: &Part, dir: &Path, stop: &AtomicBool, tell: impl Fn(u64)) -> Result<(), String> {
    get_from(&p.address(), p, dir, stop, tell).await
}

async fn get_from(address: &str, p: &Part, dir: &Path, stop: &AtomicBool, tell: impl Fn(u64)) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(no_room)?;
    let to = p.coming(dir);
    let mut have = size_of(&to);
    if have > p.bytes {
        let _ = std::fs::remove_file(&to);
        have = 0;
    }
    tell(have);
    if have < p.bytes {
        let lost = |e: reqwest::Error| {
            eprintln!("[fetch] {}: {}", p.file, e);
            "The download stopped. Check the internet connection, then try again. It goes on where it stopped.".to_string()
        };
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(60))
            .build()
            .map_err(lost)?;
        let mut ask = client.get(address);
        if have > 0 {
            ask = ask.header("Range", format!("bytes={}-", have));
        }
        let mut res = ask.send().await.map_err(lost)?.error_for_status().map_err(lost)?;
        // A server that starts over sends 200, not 206.
        if res.status() != reqwest::StatusCode::PARTIAL_CONTENT {
            have = 0;
        }
        let mut f = std::fs::OpenOptions::new().create(true).write(true).append(have > 0).truncate(have == 0).open(&to).map_err(no_room)?;
        let mut told = std::time::Instant::now();
        loop {
            // Stop works while nothing comes in, too.
            let next = tokio::select! {
                c = res.chunk() => Some(c.map_err(lost)?),
                _ = tokio::time::sleep(Duration::from_millis(500)) => None,
            };
            if stop.load(Relaxed) {
                return Err(STOPPED.into());
            }
            let bytes = match next {
                Some(Some(b)) => b,
                Some(None) => break,
                None => continue,
            };
            f.write_all(&bytes).map_err(no_room)?;
            have += bytes.len() as u64;
            if have > p.bytes {
                break;
            }
            if told.elapsed() > Duration::from_millis(250) {
                told = std::time::Instant::now();
                tell(have);
            }
        }
        f.flush().map_err(no_room)?;
        tell(have);
    }
    let (file, want) = (to.clone(), p.sha256);
    let good = tauri::async_runtime::spawn_blocking(move || sha256(&file).map(|s| s == want))
        .await
        .map_err(|e| e.to_string())?
        .map_err(no_room)?;
    if !good {
        // A part that is only short can still go on; a wrong one cannot.
        if have >= p.bytes {
            let _ = std::fs::remove_file(&to);
            return Err("The download arrived damaged and was thrown away. Try again.".into());
        }
        return Err("The download stopped early. Try again. It goes on where it stopped.".into());
    }
    std::fs::rename(to, dir.join(p.file)).map_err(no_room)
}

fn sha256(path: &Path) -> std::io::Result<String> {
    let mut f = std::fs::File::open(path)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(h.finalize().iter().map(|b| format!("{:02x}", b)).collect())
}

/// Get a program that comes as a zip: only `exe`, and the files that `wanted`
/// says yes to. The zip goes away again.
pub async fn get_program(zip: &'static Part, dir: &Path, place: &str, exe: &'static str, wanted: fn(&str) -> bool, stop: &AtomicBool, tell: impl Fn(u64)) -> Result<(), String> {
    if !zip.here(dir) {
        get(zip, dir, stop, tell).await?;
    }
    let (dir, place) = (dir.to_path_buf(), dir.join(place));
    tauri::async_runtime::spawn_blocking(move || {
        // Unpacked beside its place first, so half a program never counts as one.
        let new = place.with_extension("new");
        let _ = std::fs::remove_dir_all(&new);
        unpack(&dir.join(zip.file), &new, exe, wanted)?;
        let _ = std::fs::remove_dir_all(&place);
        std::fs::rename(&new, &place).map_err(no_room)?;
        let _ = std::fs::remove_file(dir.join(zip.file));
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Only plain names, so nothing can land outside the folder.
fn unpack(zip: &Path, to: &Path, exe: &str, wanted: fn(&str) -> bool) -> Result<(), String> {
    let bad = |e: zip::result::ZipError| format!("The program could not be unpacked: {}", e);
    std::fs::create_dir_all(to).map_err(no_room)?;
    let mut z = zip::ZipArchive::new(std::fs::File::open(zip).map_err(no_room)?).map_err(bad)?;
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(bad)?;
        let name = f.name().map_err(bad)?.rsplit(['/', '\\']).next().unwrap_or_default().to_string();
        if name.is_empty() || (name != exe && !wanted(&name)) {
            continue;
        }
        let mut out = std::fs::File::create(to.join(&name)).map_err(no_room)?;
        std::io::copy(&mut f, &mut out).map_err(no_room)?;
    }
    if !to.join(exe).is_file() {
        return Err("The download has no program in it.".into());
    }
    bring_cpp(to).map_err(no_room)
}

/// Both programs need these parts of Microsoft's C++, and a new Windows may
/// not have them. Beside a program they are found first.
pub fn bring_cpp(to: &Path) -> std::io::Result<()> {
    for (name, bytes) in CPP {
        if !bytes.is_empty() && !to.join(name).is_file() {
            std::fs::write(to.join(name), bytes)?;
        }
    }
    Ok(())
}

/// Put here by `build.rs`.
const CPP: [(&str, &[u8]); 4] = [
    ("msvcp140.dll", include_bytes!(concat!(env!("OUT_DIR"), "/msvcp140.dll"))),
    ("vcruntime140.dll", include_bytes!(concat!(env!("OUT_DIR"), "/vcruntime140.dll"))),
    ("vcruntime140_1.dll", include_bytes!(concat!(env!("OUT_DIR"), "/vcruntime140_1.dll"))),
    // Work on many cores at once. Without it, the voice program does not start.
    ("vcomp140.dll", include_bytes!(concat!(env!("OUT_DIR"), "/vcomp140.dll"))),
];

#[cfg(test)]
mod tests {
    use super::*;

    fn folder() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("anukri-fetch-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn only_the_program_and_what_it_needs_are_unpacked() {
        let dir = folder();
        let zip = dir.join("p.zip");
        let mut z = zip::ZipWriter::new(std::fs::File::create(&zip).unwrap());
        for n in ["Release/", "Release/run.exe", "Release/ggml.dll", "Release/other.exe", "../../evil.dll"] {
            z.start_file(n, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(b"x").unwrap();
        }
        z.finish().unwrap();
        unpack(&zip, &dir.join("program"), "run.exe", |n| n.ends_with(".dll")).unwrap();
        let mut got: Vec<_> = std::fs::read_dir(dir.join("program")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        got.sort();
        assert_eq!(got, ["evil.dll", "ggml.dll", "msvcp140.dll", "run.exe", "vcomp140.dll", "vcruntime140.dll", "vcruntime140_1.dll"]);
        assert!(!dir.parent().unwrap().join("evil.dll").exists());
        // A pack from before 0.1.9 came without this one.
        let one = dir.join("program").join("vcomp140.dll");
        std::fs::remove_file(&one).unwrap();
        bring_cpp(&dir.join("program")).unwrap();
        assert!(std::fs::metadata(&one).unwrap().len() > 0);
        assert!(unpack(&zip, &dir.join("none"), "missing.exe", |_| false).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// A server that gives these answers, one for each question, and hears them.
    fn answers(all: Vec<&'static str>) -> (String, std::sync::mpsc::Receiver<String>) {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let (at, (tell, heard)) = (format!("http://{}/f", l.local_addr().unwrap()), std::sync::mpsc::channel());
        std::thread::spawn(move || {
            for a in all {
                let (mut s, _) = l.accept().unwrap();
                let mut b = [0u8; 4096];
                let n = s.read(&mut b).unwrap();
                tell.send(String::from_utf8_lossy(&b[..n]).to_lowercase()).unwrap();
                let _ = s.write_all(a.as_bytes());
            }
        });
        (at, heard)
    }

    #[tokio::test]
    async fn a_download_goes_on_where_it_stopped_and_is_checked() {
        // SHA-256 of "hello world".
        const P: Part = Part { file: "f.bin", from: "", bytes: 11, sha256: "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9" };
        let (dir, stop) = (folder(), AtomicBool::new(false));
        let (at, heard) = answers(vec![
            "HTTP/1.1 200 OK\r\nconnection: close\r\n\r\nhello ",
            "HTTP/1.1 206 Partial Content\r\nconnection: close\r\n\r\nworld",
        ]);
        assert!(get_from(&at, &P, &dir, &stop, |_| {}).await.unwrap_err().contains("stopped early"));
        assert_eq!((P.here(&dir), P.begun(&dir)), (false, 6));
        get_from(&at, &P, &dir, &stop, |_| {}).await.unwrap();
        assert!(!heard.recv().unwrap().contains("range:") && heard.recv().unwrap().contains("range: bytes=6-"));
        assert!(P.here(&dir) && P.begun(&dir) == 0);

        // Right size and wrong content: gone, so the next try starts over.
        std::fs::remove_file(dir.join(P.file)).unwrap();
        let (at, _heard) = answers(vec!["HTTP/1.1 200 OK\r\nconnection: close\r\n\r\nhello_world"]);
        assert!(get_from(&at, &P, &dir, &stop, |_| {}).await.unwrap_err().contains("damaged"));
        assert_eq!((P.here(&dir), P.begun(&dir)), (false, 0));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
