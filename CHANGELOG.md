# Changelog

All notable changes to Gnoril Mobile are documented in this file.

## [Unreleased]

## [0.1.0] - 2026-12-26

### Added
- **Expo Mobile App MVP**: offline-first Library, EPUB & PDF Reader, Saved Highlights/Bookmarks, Minimal Chat & Research, and Settings screens with Light, Dark, and Sepia themes — @thlurte
- **Offline EPUB Parser & SQLite Storage**: pure-JS JSZip EPUB parsing, local cover/file storage, SQLite FTS5 full-text search, persistent chapter/scroll progress, collections, and reading streaks — @thlurte
- **Selection Tools**: 5-color highlights, notes, Dictionary lookup, Wikipedia summary lookup, and spoiler-free in-book AI chat with clickable `[1]` passage citations — @thlurte
- **On-Device Vector Search (ONNX)**: bundled `onnxruntime-react-native` with pure-JS BERT WordPiece tokenization, quantized `Xenova/jina-embeddings-v2-small-en` (~31 MB) download/indexing, and Hybrid Vector + FTS5 (RRF) search — @thlurte
- **CI & Automated GitHub Releases**: PR **Typecheck & Build** workflow and tag-triggered Android release APK build + GitHub Release publishing (`vX.Y.Z`) — @thlurte
- **Repository Governance**: PR/issue templates, contributing & release documentation, and branch protection rulesets (#1) — @thlurte
