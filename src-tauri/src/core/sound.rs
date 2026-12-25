//! The sound of a video or a recording, taken out with what Windows has
//! already (Media Foundation), so nobody has to install a video tool (R1.13).
//!
//! It reads what the Windows players read: MP4, MOV, M4A, MP3, WAV, WMA, MKV,
//! WebM and FLAC. A file is decoded piece by piece, so a long video never sits
//! in memory.

use std::path::Path;

/// What to write.
#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    /// 16 kHz, one channel, not packed: what the speech model reads.
    Wav,
    /// Small, and any player can play it: what the app keeps. About 43 MB for an hour.
    M4a,
}

impl Kind {
    fn rate(self) -> u32 {
        match self {
            Kind::Wav => 16_000,
            // The packer in Windows takes 44100 or 48000 only.
            Kind::M4a => 48_000,
        }
    }
}

/// Write the first sound track of `from` to `to`, and give its length in
/// seconds. `go_on` gets the part that is done, 0 to 1, and stops the work
/// when it gives false.
#[cfg(windows)]
pub fn take(from: &Path, to: &Path, kind: Kind, go_on: &dyn Fn(f64) -> bool) -> Result<f64, String> {
    media_parts()?;
    with_com(to, || unsafe { media::take(from, to, kind, go_on) })
}

/// Write what the microphone hears to `to`, as the speech model reads it, until
/// `go_on` gives false. It gets the seconds so far and the newest piece of
/// sound. `microphone` is an id from `microphones`; when it is empty or not
/// connected, the one chosen in Windows is used. Gives the length in seconds.
#[cfg(windows)]
pub fn record(to: &Path, microphone: &str, go_on: &dyn Fn(f64, &[u8]) -> bool) -> Result<f64, String> {
    media_parts()?;
    with_com(to, || unsafe { media::record(to, microphone, go_on) })
}

#[derive(serde::Serialize)]
pub struct Microphone {
    pub id: String,
    pub name: String,
}

/// The microphones that are connected now. Opens none of them.
#[cfg(windows)]
pub fn microphones() -> Result<Vec<Microphone>, String> {
    media_parts()?;
    in_com(|| unsafe { media::microphones() }).map_err(|e| format!("Windows does not say which microphones there are: {}", e))
}

/// Some Windows editions ("N") have no media parts. They are loaded at the first
/// use (build.rs), and using one that is not there ends the program. So ask first.
#[cfg(windows)]
pub fn media_parts() -> Result<(), String> {
    use windows::core::w;
    use windows::Win32::System::LibraryLoader::{LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32};
    for dll in [w!("mfplat.dll"), w!("mf.dll"), w!("mfreadwrite.dll")] {
        if unsafe { LoadLibraryExW(dll, None, LOAD_LIBRARY_SEARCH_SYSTEM32) }.is_err() {
            return Err("This Windows has no parts for sound and video. In Windows Settings, open Optional features and add the Media Feature Pack.".into());
        }
    }
    Ok(())
}

#[cfg(windows)]
fn with_com(to: &Path, work: impl FnOnce() -> Result<f64, String>) -> Result<f64, String> {
    let done = in_com(work);
    if done.is_err() {
        let _ = std::fs::remove_file(to);
    }
    done
}

#[cfg(windows)]
fn in_com<T>(work: impl FnOnce() -> T) -> T {
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
    // Each thread that uses it starts it, and it is counted, so this is safe
    // beside the web view, which has a thread of its own.
    let com = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
    let done = work();
    if com {
        unsafe { CoUninitialize() };
    }
    done
}

#[cfg(not(windows))]
pub fn take(_: &Path, _: &Path, _: Kind, _: &dyn Fn(f64) -> bool) -> Result<f64, String> {
    Err("Anukri can take the sound out of a file only on Windows for now.".into())
}

#[cfg(not(windows))]
pub fn record(_: &Path, _: &str, _: &dyn Fn(f64, &[u8]) -> bool) -> Result<f64, String> {
    Err("Anukri can use the microphone only on Windows for now.".into())
}

#[cfg(not(windows))]
pub fn microphones() -> Result<Vec<Microphone>, String> {
    Ok(vec![])
}

/// How loud a piece of sound is, 0 to 1: the average size of its waves.
pub fn loudness(pcm: &[u8]) -> f32 {
    let n = pcm.len() / 2;
    let sum: f64 = pcm.as_chunks::<2>().0.iter().map(|b| (i16::from_le_bytes([b[0], b[1]]) as f64 / 32768.0).powi(2)).sum();
    if n == 0 { 0.0 } else { (sum / n as f64).sqrt() as f32 }
}

/// The first 44 bytes of a WAV file with this many bytes of sound after them.
fn wav_header(rate: u32, bytes: u32) -> Vec<u8> {
    let mut h = Vec::with_capacity(44);
    h.extend(b"RIFF");
    h.extend((36 + bytes).to_le_bytes());
    h.extend(b"WAVEfmt ");
    h.extend(16u32.to_le_bytes());
    h.extend([1, 0, 1, 0]); // not packed, one channel
    h.extend(rate.to_le_bytes());
    h.extend((rate * 2).to_le_bytes());
    h.extend([2, 0, 16, 0]); // 2 bytes for each moment, 16 bits
    h.extend(b"data");
    h.extend(bytes.to_le_bytes());
    h
}

/// A whole WAV file for the speech model, from its sound.
pub fn wav(pcm: &[u8]) -> Vec<u8> {
    [&wav_header(Kind::Wav.rate(), pcm.len() as u32), pcm].concat()
}

pub const STOPPED: &str = "Stopped.";

#[cfg(windows)]
mod media {
    use super::{wav_header, Kind, Microphone, STOPPED};
    use std::io::{Seek, SeekFrom, Write};
    use std::path::Path;
    use windows::core::{Result as Win, GUID, HSTRING, PWSTR};
    use windows::Win32::Media::MediaFoundation::*;
    use windows::Win32::System::Com::CoTaskMemFree;

    const TICKS: f64 = 10_000_000.0;

    /// One channel of plain sound, 16 bits.
    unsafe fn plain(rate: u32) -> Win<IMFMediaType> {
        let t = MFCreateMediaType()?;
        t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        t.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_PCM)?;
        t.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 1)?;
        t.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, rate)?;
        t.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
        t.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 2)?;
        t.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, rate * 2)?;
        t.SetUINT32(&MF_MT_ALL_SAMPLES_INDEPENDENT, 1)?;
        Ok(t)
    }

    unsafe fn packer(to: &Path, input: &IMFMediaType) -> Win<(IMFSinkWriter, u32)> {
        // Without this Windows holds the writing back.
        let mut fast = None;
        MFCreateAttributes(&mut fast, 1)?;
        if let Some(a) = &fast {
            a.SetUINT32(&MF_SINK_WRITER_DISABLE_THROTTLING, 1)?;
        }
        let w = MFCreateSinkWriterFromURL(&HSTRING::from(to), None, fast.as_ref())?;
        let t = MFCreateMediaType()?;
        t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        t.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_AAC)?;
        t.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 1)?;
        t.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, 48_000)?;
        t.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
        // The smallest it takes, and plenty for speech.
        t.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, 12_000)?;
        let n = w.AddStream(&t)?;
        w.SetInputMediaType(n, input, None)?;
        w.BeginWriting()?;
        Ok((w, n))
    }

    enum Out {
        Wav(std::io::BufWriter<std::fs::File>, u32),
        M4a(IMFSinkWriter, u32),
    }

    pub unsafe fn take(from: &Path, to: &Path, kind: Kind, go_on: &dyn Fn(f64) -> bool) -> Result<f64, String> {
        let bad = |e: windows::core::Error| {
            eprintln!("[sound] {}: {}", from.display(), e);
            "Windows cannot read the sound of this file. It may be damaged, or of a kind Windows does not know.".to_string()
        };
        let disk = |e: std::io::Error| format!("The sound could not be saved: {}", e);
        MFStartup(MF_VERSION, MFSTARTUP_FULL).map_err(bad)?;

        const SOUND: u32 = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;
        let reader = MFCreateSourceReaderFromURL(&HSTRING::from(from), None).map_err(bad)?;
        reader.SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false).map_err(bad)?;
        reader.SetStreamSelection(SOUND, true).map_err(|_| "There is no sound in this file.".to_string())?;
        let form = plain(kind.rate()).map_err(bad)?;
        reader.SetCurrentMediaType(SOUND, None, &form).map_err(bad)?;
        let length = reader
            .GetPresentationAttribute(MF_SOURCE_READER_MEDIASOURCE.0 as u32, &MF_PD_DURATION)
            .ok()
            .and_then(|v| u64::try_from(&v).ok())
            .unwrap_or(0) as f64;

        let mut out = match kind {
            Kind::Wav => {
                let mut f = std::io::BufWriter::new(std::fs::File::create(to).map_err(disk)?);
                f.write_all(&wav_header(kind.rate(), 0)).map_err(disk)?;
                Out::Wav(f, 0)
            }
            Kind::M4a => packer(to, &form).map(|(w, n)| Out::M4a(w, n)).map_err(bad)?,
        };

        let mut end = 0i64;
        loop {
            let (mut flags, mut at, mut sample) = (0u32, 0i64, None);
            reader.ReadSample(SOUND, 0, None, Some(&mut flags), Some(&mut at), Some(&mut sample)).map_err(bad)?;
            if let Some(s) = sample {
                match &mut out {
                    Out::Wav(f, bytes) => {
                        let b = s.ConvertToContiguousBuffer().map_err(bad)?;
                        let (mut p, mut n) = (std::ptr::null_mut(), 0u32);
                        b.Lock(&mut p, None, Some(&mut n)).map_err(bad)?;
                        // A pause in the track is written as silence, or
                        // every time after it would be too early.
                        let due = ((at as f64 / TICKS) * kind.rate() as f64) as u32 * 2;
                        let gap = due.saturating_sub(*bytes);
                        let wrote = (if gap > kind.rate() / 5 { std::io::copy(&mut std::io::Read::take(std::io::repeat(0), gap as u64), f) } else { Ok(0) })
                            .and_then(|g| f.write_all(std::slice::from_raw_parts(p, n as usize)).map(|_| g as u32));
                        let _ = b.Unlock();
                        *bytes += n + wrote.map_err(disk)?;
                    }
                    Out::M4a(w, stream) => w.WriteSample(*stream, &s).map_err(bad)?,
                }
                end = at + s.GetSampleDuration().unwrap_or(0);
                if !go_on(if length > 0.0 { (end as f64 / length).min(1.0) } else { 0.0 }) {
                    return Err(STOPPED.into());
                }
            }
            if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                break;
            }
        }
        if end == 0 {
            return Err("There is no sound in this file.".into());
        }
        match out {
            Out::Wav(mut f, bytes) => {
                f.seek(SeekFrom::Start(0)).map_err(disk)?;
                f.write_all(&wav_header(kind.rate(), bytes)).map_err(disk)?;
                f.flush().map_err(disk)?;
            }
            Out::M4a(w, _) => w.Finalize().map_err(bad)?,
        }
        Ok(end as f64 / TICKS)
    }

    /// Asks Windows for a microphone, of `n` things said about it.
    unsafe fn any_microphone(n: u32) -> Win<IMFAttributes> {
        let mut which = None;
        MFCreateAttributes(&mut which, n)?;
        let which = which.ok_or_else(windows::core::Error::empty)?;
        which.SetGUID(&MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE, &MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_AUDCAP_GUID)?;
        Ok(which)
    }

    pub unsafe fn microphones() -> Win<Vec<Microphone>> {
        MFStartup(MF_VERSION, MFSTARTUP_FULL)?;
        let (mut list, mut n) = (std::ptr::null_mut(), 0u32);
        MFEnumDeviceSources(&any_microphone(1)?, &mut list, &mut n)?;
        let word = |m: &IMFActivate, key: &GUID| -> Win<String> {
            let (mut text, mut len) = (PWSTR::null(), 0u32);
            m.GetAllocatedString(key, &mut text, &mut len)?;
            let said = String::from_utf16_lossy(text.as_wide());
            CoTaskMemFree(Some(text.0 as _));
            Ok(said)
        };
        let mut out = Vec::new();
        for i in 0..n as usize {
            // Taken out of the list, so it is let go here.
            let Some(m) = (*list.add(i)).take() else { continue };
            if let (Ok(id), Ok(name)) = (word(&m, &MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_AUDCAP_ENDPOINT_ID), word(&m, &MF_DEVSOURCE_ATTRIBUTE_FRIENDLY_NAME)) {
                out.push(Microphone { id, name });
            }
        }
        CoTaskMemFree(Some(list as _));
        Ok(out)
    }

    unsafe fn open(microphone: &str) -> Win<IMFMediaSource> {
        if !microphone.is_empty() {
            let which = any_microphone(2)?;
            which.SetString(&MF_DEVSOURCE_ATTRIBUTE_SOURCE_TYPE_AUDCAP_ENDPOINT_ID, &HSTRING::from(microphone))?;
            match MFCreateDeviceSource(&which) {
                Ok(mic) => return Ok(mic),
                Err(e) => eprintln!("[sound] the chosen microphone: {}. The one of Windows instead.", e),
            }
        }
        MFCreateDeviceSource(&any_microphone(1)?)
    }

    pub unsafe fn record(to: &Path, microphone: &str, go_on: &dyn Fn(f64, &[u8]) -> bool) -> Result<f64, String> {
        const DENIED: windows::core::HRESULT = windows::core::HRESULT(0x8007_0005_u32 as i32);
        let bad = |e: windows::core::Error| {
            eprintln!("[sound] microphone: {}", e);
            if e.code() == DENIED {
                "Windows does not let Anukri use the microphone. Turn it on in Windows Settings, under Privacy & security, Microphone.".to_string()
            } else {
                "Anukri cannot hear a microphone. Check that one is connected and chosen in Windows.".to_string()
            }
        };
        let disk = |e: std::io::Error| format!("The sound could not be saved: {}", e);
        MFStartup(MF_VERSION, MFSTARTUP_FULL).map_err(bad)?;
        let mic = open(microphone).map_err(bad)?;

        const SOUND: u32 = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;
        let rate = Kind::Wav.rate();
        let hear = || -> Result<f64, String> {
            let reader = MFCreateSourceReaderFromMediaSource(&mic, None).map_err(bad)?;
            reader.SetCurrentMediaType(SOUND, None, &plain(rate).map_err(bad)?).map_err(bad)?;
            let mut f = std::io::BufWriter::new(std::fs::File::create(to).map_err(disk)?);
            f.write_all(&wav_header(rate, 0)).map_err(disk)?;
            let mut bytes = 0u32;
            loop {
                let (mut flags, mut sample) = (0u32, None);
                reader.ReadSample(SOUND, 0, None, Some(&mut flags), None, Some(&mut sample)).map_err(bad)?;
                let mut new = Vec::new();
                if let Some(s) = sample {
                    let b = s.ConvertToContiguousBuffer().map_err(bad)?;
                    let (mut p, mut n) = (std::ptr::null_mut(), 0u32);
                    b.Lock(&mut p, None, Some(&mut n)).map_err(bad)?;
                    new = std::slice::from_raw_parts(p, n as usize).to_vec();
                    let _ = b.Unlock();
                    f.write_all(&new).map_err(disk)?;
                    bytes += n;
                }
                let ended = flags & (MF_SOURCE_READERF_ENDOFSTREAM.0 | MF_SOURCE_READERF_ERROR.0) as u32 != 0;
                if !go_on(bytes as f64 / (rate * 2) as f64, &new) || ended {
                    break;
                }
            }
            f.seek(SeekFrom::Start(0)).map_err(disk)?;
            f.write_all(&wav_header(rate, bytes)).map_err(disk)?;
            f.flush().map_err(disk)?;
            Ok(bytes as f64 / (rate * 2) as f64)
        };
        let done = hear();
        // Lets go of the microphone now, so its light in Windows goes out.
        let _ = mic.Shutdown();
        done
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn sound_is_packed_and_unpacked_with_its_length_kept() {
        let dir = std::env::temp_dir().join(format!("anukri-sound-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        // Three seconds of a tone, in stereo speed 44100, one channel.
        let tone: Vec<u8> = (0..44_100 * 3).flat_map(|i| (((i as f64 * 0.06).sin() * 9000.0) as i16).to_le_bytes()).collect();
        let first = dir.join("a tone.wav");
        std::fs::write(&first, [wav_header(44_100, tone.len() as u32), tone].concat()).unwrap();

        let (small, back) = (dir.join("kept.m4a"), dir.join("back.wav"));
        let secs = take(&first, &small, Kind::M4a, &|_| true).unwrap();
        assert!((secs - 3.0).abs() < 0.1, "{secs}");
        take(&small, &back, Kind::Wav, &|_| true).unwrap();
        let wav = std::fs::read(&back).unwrap();
        let bytes = u32::from_le_bytes(wav[40..44].try_into().unwrap());
        assert_eq!(bytes as usize, wav.len() - 44);
        assert!((bytes as f64 / 32_000.0 - 3.0).abs() < 0.2, "{bytes}");
        assert!(wav[44..].iter().any(|b| *b != 0), "only silence");

        // Stopped, and not a sound file: an error, and nothing left behind.
        assert_eq!(take(&first, &back, Kind::Wav, &|_| false).unwrap_err(), STOPPED);
        std::fs::write(dir.join("fake.mp4"), b"not a video").unwrap();
        assert!(take(&dir.join("fake.mp4"), &back, Kind::Wav, &|_| true).is_err());
        assert!(!back.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn loudness_goes_from_silence_to_full() {
        assert_eq!(loudness(&[]), 0.0);
        assert_eq!(loudness(&[0; 64]), 0.0);
        assert!((loudness(&[0, 0x80, 0, 0x80]) - 1.0).abs() < 0.01);
    }

    /// Opens the real microphone for half a second, twice, and keeps nothing:
    /// one that is not connected, so the one of Windows takes over, and the
    /// first in the list.
    /// `cargo test --lib hear_the_microphone -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn hear_the_microphone() {
        let to = std::env::temp_dir().join(format!("anukri-mic-{}.wav", uuid::Uuid::new_v4()));
        let all = microphones().unwrap();
        for m in &all {
            println!("{} = {}", m.name, m.id);
        }
        for id in ["nothing", all[0].id.as_str()] {
            let (t, top) = (std::time::Instant::now(), std::cell::Cell::new(0f32));
            let secs = record(&to, id, &|s, pcm| {
                top.set(top.get().max(loudness(pcm)));
                s < 0.5
            });
            println!("{secs:?} in {:?}, loudest {}", t.elapsed(), top.get());
            let _ = std::fs::remove_file(&to);
        }
    }

    /// `SOUND_FROM=talk.mp4 cargo test --lib take_a_real_file -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn take_a_real_file() {
        let from = std::path::PathBuf::from(std::env::var("SOUND_FROM").unwrap());
        let t = std::time::Instant::now();
        let (m, w) = (from.with_extension("kept.m4a"), from.with_extension("kept.wav"));
        println!("{:?} in {:?}", take(&from, &m, Kind::M4a, &|_| true), t.elapsed());
        println!("{:?} in {:?}", take(&m, &w, Kind::Wav, &|_| true), t.elapsed());
    }
}
