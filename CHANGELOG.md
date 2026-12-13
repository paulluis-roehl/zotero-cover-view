# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/2.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Security

- update dependency on `zotero-plugin-toolkit` from `^5.2.0` to `^6.0.0` (closes #21)

## [0.6.2] - 2026-12-13

### Changed

- PDF covers now render from cached disk file instead of base64 string (improves performance)

### Fixed

- render PDF covers that contain soft masks and transfer functions

## [0.6.1] - 2026-11-20

### Added

- large PDF files can now load covers in chunks, rather than having the whole file loaded into memory
- items with missing attachments are re-checked when selected

### Changed

- completely rewrote the test suite

### Fixed

- downloading a missing attachment triggers cover re-render
- changing a file's size or modification time outside of Zotero now triggers cover re-render
- fixed a bug where the pdf reader could trigger cover re-renders

### Deprecated

- old PDF cover fallback (only relevant for Zotero v<7)

## [0.6.0] - 2026-10-19

### Added

- covers are displayed in the Item Pane

### Changed

- attachments are now ranked by Zotero's native ranking instead of by file type
- pdf covers are stored in higher resolution

## [0.5.3] - 2026-10-08

### Fixed

- Preserve visible item in grid view upon grid resizing
- File drops now use native handler

## [0.5.0]

- Drag-and-drop files in grid view
- Enhance grid view display options
- Enhance settings

## [0.4.1]

- Cache metadata cover search results across Zotero restarts, so unchanged books do not repeat Open Library searches.
- Render complete PDF covers for scanned pages whose CCITT-compressed images were previously omitted.

## [0.4.0]

- Optional cover search based on metadata
- Add more keyboard shortcuts
- Add context menu to grid view
- Option to change grid size (and `ctrl+scroll` shortcut)

## [0.3.3]

- Keep rapid grid selection changes in order, so clicks and keyboard actions apply to the intended items.
- Wait for Zotero to confirm the current selection before running item commands, and recover cleanly if a selection change fails.

## [0.3.2]

- Navigate the cover grid with arrow keys, Home, and End; movement follows the visual layout as the grid resizes.
- Use modifier keys to select multiple items, and run familiar item commands directly from the grid.
- Keep the selected collection and grid focus stable when clicking items, switching views, reordering items, or deleting an item.

[Unreleased]: https://github.com/paulluis-roehl/zotero-cover-view/compare/v0.6.2...HEAD
[0.6.2]: https://github.com/paulluis-roehl/zotero-cover-view/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/paulluis-roehl/zotero-cover-view/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/paulluis-roehl/zotero-cover-view/compare/v0.5.3...v0.6.0
[0.5.3]: https://github.com/paulluis-roehl/zotero-cover-view/compare/v0.5.0...v0.5.3
[0.5.0]: https://github.com/paulluis-roehl/zotero-cover-view/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/paulluis-roehl/zotero-cover-view/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/paulluis-roehl/zotero-cover-view/compare/v0.3.3...v0.4.0
[0.3.3]: https://github.com/paulluis-roehl/zotero-cover-view/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/paulluis-roehl/zotero-cover-view/compare/v0.3.1...v0.3.2
