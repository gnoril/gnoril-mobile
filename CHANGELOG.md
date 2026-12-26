# Changelog

All notable changes to Gnoril Mobile are documented in this file.

## [Unreleased]

## [0.1.4] - 2026-12-26

### Added
- **Unsigned iOS `.ipa` Release Build**: added a `build-ios` job on `macos-latest` to generate `gnoril-mobile-v<version>-ios-unsigned.ipa` + SHA-256 checksum for sideloading via AltStore/SideStore/Sideloadly (#27) — @thlurte
- **Automatic ONNX Model Download**: downloads the on-device embedding model in the background on startup and removed the manual download card from Settings (#25) — @thlurte

### Changed
- **Minimal Library UI & In-App Logo**: removed the sample book section, changed the Import button to an icon, and switched the in-app header logo to `gnoril.png` with internal padding (#26) — @thlurte

## [0.1.3] - 2026-12-26

### Added
- **Library Quick Sync Button**: one-tap **Sync** icon beside **Import** on the Library header when paired with Desktop (#20, #22) — @thlurte
- **Book Deletion Tombstones**: deleting a synced book records a `book` tombstone by `content_hash` and applies incoming `book` tombstones during sync (#17, #21) — @thlurte

### Fixed
- **Text-Aligned Desktop Embeddings**: aligns Desktop-synced `jina-embeddings-v2-small-en` vectors by normalized chunk text instead of raw `chunk_id` index (#19, #21) — @thlurte

### Performance
- **Streaming LAN Downloads**: downloads EPUB/PDF files directly to disk via `File.downloadFileAsync` without buffering full files in RAM (#15) — @thlurte

## [0.1.2] - 2026-12-26

### Fixed
- **Startup Crash (`Cannot read property 'install' of null`)**: lazily load `onnxruntime-react-native` only during inference when `NativeModules.Onnxruntime` is available, preventing the release APK from crashing at launch — @thlurte

## [0.1.1] - 2026-12-26

### Added
- **Local Wi-Fi Sync**: pair directly with Gnoril Desktop on the same LAN using a one-time 6-digit code to sync EPUB/PDF books, reading progress, highlights, bookmarks, collections, and reading streaks with zero cloud dependency — @thlurte
- **LAN Network Permissions**: configured Android cleartext LAN support and iOS local networking permissions for release builds — @thlurte

### Performance
- **Per-ABI Android Release APKs**: split release builds into dedicated `arm64-v8a` and `armeabi-v7a` APKs (dropping x86/x86_64 emulators), cutting APK size by ~4× and speeding up CI builds (#10) — @thlurte

## [0.1.0] - 2026-12-26

### Added
- **Expo Mobile App MVP**: offline-first Library, EPUB & PDF Reader, Saved Highlights/Bookmarks, Minimal Chat & Research, and Settings screens with Light, Dark, and Sepia themes — @thlurte
- **Offline EPUB Parser & SQLite Storage**: pure-JS JSZip EPUB parsing, local cover/file storage, SQLite FTS5 full-text search, persistent chapter/scroll progress, collections, and reading streaks — @thlurte
- **Selection Tools**: 5-color highlights, notes, Dictionary lookup, Wikipedia summary lookup, and spoiler-free in-book AI chat with clickable `[1]` passage citations — @thlurte
- **On-Device Vector Search (ONNX)**: bundled `onnxruntime-react-native` with pure-JS BERT WordPiece tokenization, quantized `Xenova/jina-embeddings-v2-small-en` (~31 MB) download/indexing, and Hybrid Vector + FTS5 (RRF) search — @thlurte
- **CI & Automated GitHub Releases**: PR **Typecheck & Build** workflow and tag-triggered Android release APK build + GitHub Release publishing (`vX.Y.Z`) — @thlurte
- **Repository Governance**: PR/issue templates, contributing & release documentation, and branch protection rulesets (#1) — @thlurte
