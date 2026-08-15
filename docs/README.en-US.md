# Smart Canvas Assistant: English Guide

[Project home](../README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja-JP.md)

> **Beta notice:** The current version is v0.2.7. The single-screen workflow has received substantial validation. The new Fusion-based multi-screen alpha assembly still needs broader testing on Resolve Studio 19, 20, 21, and Windows. Verify a small batch before production use.

## What it is

Smart Canvas Assistant is a Chinese-language Workflow Integration plugin for DaVinci Resolve Studio. It reads names and target dimensions from manual entries or Excel, chooses horizontal or vertical source media, creates fill-to-frame timelines, and adds final outputs to the Deliver queue for manual confirmation.

The plugin does not call `StartRendering()` and does not automatically remove existing Resolve timelines, media, or render jobs.

## Main features

- Add media by drag-and-drop, file picker, or Media Pool selection.
- Prefer horizontal media for horizontal targets and vertical media for vertical targets; choose the closest aspect ratio when several candidates exist.
- Support single-screen `960×640` and horizontal multi-screen `(560+440)×320` tasks.
- Add multiple independent task cards in one batch.
- Parse `.xlsx`, `.xls`, `.xlsb`, and `.csv` locally without uploading spreadsheet data.
- Classify spreadsheet rows as Ready, Needs confirmation, Unsupported, or Skipped.
- Bulk-select, search, filter, preserve pending rows, and export an outstanding-work workbook.
- Queue final composites only by default, with optional child-output jobs.
- Save diagnostic logs to the output directory, copy them, or save them elsewhere.
- Block dimensions below 256 pixels before Resolve silently clamps them.

## Supported naming and dimension formats

Single screen:

```text
Qingdao-Wanda-Plaza-560×320
```

Two screens:

```text
Qingdao-Wanda-Plaza-(560+440)×320
```

Three screens:

```text
Project-Name-(384+512+384)×768
```

Widths inside parentheses are placed from left to right. The final canvas width is their sum.

## Installation

### macOS package

1. Download the latest `.pkg` from GitHub Releases.
2. Quit DaVinci Resolve completely.
3. Open the package and follow the macOS installer.
4. Restart Resolve.
5. Open `Workspace → Workflow Integrations → 智能画幅助手`.

The installer copies the version-matched `WorkflowIntegration.node` from the local Resolve installation. Run the installer again after upgrading between Resolve 19, 20, and 21.

### macOS source install

```zsh
chmod +x scripts/install-macos.sh scripts/uninstall-macos.sh
./scripts/install-macos.sh
```

Uninstall:

```zsh
./scripts/uninstall-macos.sh
```

### Windows source install

Run PowerShell as Administrator:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\install-windows.ps1
```

## Basic workflow

1. Open a project in Resolve.
2. Open the plugin and add horizontal and vertical source videos, or select them in the Media Pool and use the selected-media button.
3. Add task cards manually or choose the Excel import action.
4. Review names, resolutions, notes, and classification results.
5. Add the checked rows. Unselected confirmation-required and unsupported rows remain available for review.
6. Expand Deliver settings to choose a preset, output directory, child-output option, and diagnostic logging.
7. Click the button to create timelines and add render jobs.
8. In the Deliver page, verify codec, names, and paths, then start rendering manually.
9. Use the next-batch action to continue with the same source media without reopening the plugin.

## Smart Excel import

Recommended five-column layout:

```text
Create? | Name | Resolution | Screen type | Notes
```

The importer also recognizes the original Chinese headers:

```text
是否制作｜名字｜分辨率｜屏幕类型｜备注
```

Example:

| Create? | Name | Resolution | Screen type | Notes |
|---|---|---|---|---|
| Yes | Mall-A | 960*640 | Flat | |
| Yes | Mall-B | (560+440)*320 | L-shaped | Keep the subject on the left screen |
| No | Mall-C | 560*320 | Flat | Paused |

Import states:

- **Ready:** Can be added directly.
- **Needs confirmation:** The size is parseable, but notes or a special screen type require review.
- **Unsupported:** Missing or ambiguous fields, decimal dimensions, edges below 256, or dimensions beyond limits.
- **Skipped:** Explicitly disabled or marked as paused/cancelled in the notes.

## Multi-screen assembly

For `(560+440)×320`, the plugin:

1. Creates filled 560×320 and 440×320 child timelines.
2. Creates a 1000×320 final timeline.
3. Uses a Fusion alpha window to remove opaque padding generated around nested timelines.
4. Places the two processed children left-to-right in the declared order.
5. Keeps audio from the first child only to avoid duplicated sound.

## Diagnostic logs

During beta testing, keep “save diagnostic log in the video output folder” enabled. A useful bug report includes:

- Plugin and Resolve versions;
- The exact dimension expression;
- A screenshot of the final timeline and viewer;
- The latest `智能画幅助手-诊断日志-*.txt` file.

Logs may contain media names and local file paths. Redact sensitive paths before posting them publicly.

## Compatibility and limitations

- Requires DaVinci Resolve **Studio**; the free edition does not load Workflow Integration plugins.
- Target versions: Resolve Studio 19, 20, and 21 on macOS and Windows.
- The plugin UI is currently Chinese.
- Multi-screen layouts are horizontal only, up to eight screens.
- Maximum canvas: 16384×16384.
- Fill-to-frame behavior crops overflow around the center.
- Primary validation environment: Resolve Studio 20.3.3 on macOS.

## Development and tests

```bash
node --test tests/*.test.js
```

Build the macOS package:

```zsh
./scripts/build-macos-pkg.sh
```

No runtime `npm install` is required. Resolve provides Electron.

