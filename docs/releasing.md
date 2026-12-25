# Make a release

Only the maintainer does this.
GitHub builds the installer, so no private folder name gets into it.

## Once: the key for updates

Installed apps take a new version only when it is signed with the key that fits `pubkey` in `src-tauri/tauri.conf.json`.
The job reads the key from the environment `release` on GitHub, and only the branch `main` may use it.

```powershell
Get-Content -Raw "$HOME\.tauri\anukri.key" | gh secret set TAURI_SIGNING_PRIVATE_KEY --env release --repo keiken-shin/anukri
```

```powershell
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD --env release --repo keiken-shin/anukri
```

Keep the key and its password in a safe place of your own too.
If they are lost, installed apps can get no update any more.

## Each time

1. Set the number, for example 0.2.0. This also makes `CHANGELOG.md` from the commits.

   ```powershell
   node scripts/version.mjs 0.2.0
   ```

   For the first release for everyone, 0.2.0, also take the line "comes soon" out of `README.md`. The website does this by itself.

2. Commit it as `chore(release): 0.2.0`, and bring it to `main` on GitHub.
3. On GitHub, open Actions, then Release, then "Run workflow". Say in a few plain sentences what is new.
4. Wait for about 20 minutes. The job runs all tests, builds and signs the installer, and makes a draft. Nobody else sees a draft.
5. Open the draft under Releases. Download the installer, and try it.
6. Press "Publish release". From now on, people can get it, and installed apps find it within a day.
7. Open Actions, then Website, then "Run workflow". The download button then gives the new version.
8. Clean the old build files, or they fill the disk: run `cargo clean` in `src-tauri`.

**Never tick "Set as a pre-release".** Installed apps would not find that version.

If something is wrong with the draft, delete it and start again. The number is still free, because the tag is made only when you publish.
