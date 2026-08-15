# Resolve Smart Canvas Assistant / 智能画幅助手

[简体中文](docs/README.zh-CN.md) · [English](docs/README.en-US.md) · [日本語](docs/README.ja-JP.md)

> **Beta notice:** v0.2.7 is a beta build. Single-screen workflows are established, while the new Fusion-based multi-screen alpha assembly still requires wider validation on DaVinci Resolve Studio 19, 20, and 21.

A Chinese-language Workflow Integration plugin for DaVinci Resolve Studio. It reads target dimensions from manual entries or Excel, selects horizontal or vertical source media, creates fill-to-frame timelines, and adds final outputs to the Deliver queue without starting rendering.

这是一个面向 DaVinci Resolve Studio 的中文工作流程插件：可从手动输入或 Excel 识别尺寸，自动选择横/竖版素材，创建满画幅时间线，并把最终成片加入交付队列，但不会自动开始渲染。

DaVinci Resolve Studio 用の中国語 Workflow Integration プラグインです。手入力または Excel から解像度を読み取り、横・縦素材を自動選択し、画面いっぱいのタイムラインを作成して Deliver キューへ追加します。レンダリングは自動開始しません。

## Highlights

- Manual and Excel-driven batch tasks.
- Single-screen and horizontal multi-screen expressions such as `960×640` and `(560+440)×320`.
- Automatic horizontal/vertical source selection and center-filled framing.
- Review states for normal, confirmation-required, invalid, and skipped spreadsheet rows.
- Final-output-only queueing by default, optional child-output queueing, and diagnostic logs.
- macOS and Windows source installers for DaVinci Resolve Studio 19–21.

## Repository layout

```text
plugin/com.mokeaigc.resolve.autofill/  Plugin source
scripts/                              Install, uninstall, and package scripts
tests/                                Parser, spreadsheet, UI, and workflow contracts
docs/                                 Chinese, English, and Japanese guides
```

## Quick start

1. Install **DaVinci Resolve Studio** and make sure its Developer/Workflow Integration files are present.
2. Download the latest package from the GitHub **Releases** page, or install from source with the scripts in `scripts/`.
3. Restart Resolve completely.
4. Open `Workspace → Workflow Integrations → 智能画幅助手`.
5. Add horizontal and vertical source videos, enter tasks manually or import Excel, then add the results to the Deliver queue.

See the full guide in your language:

- [中文说明与使用指南](docs/README.zh-CN.md)
- [English description and user guide](docs/README.en-US.md)
- [日本語の説明・使用ガイド](docs/README.ja-JP.md)

## Development

```bash
node --test tests/*.test.js
```

The runtime does not require `npm install`. Resolve provides Electron, and the installer copies the version-matched `WorkflowIntegration.node` from the local Resolve installation.

## Project status

- Current beta: **v0.2.7**
- Primary validation environment: **DaVinci Resolve Studio 20.3.3 on macOS**
- Resolve 19 and 21, Windows, and multi-screen Fusion assembly require broader community testing.

This is an independent community project and is not affiliated with or endorsed by Blackmagic Design. DaVinci Resolve is a trademark of Blackmagic Design Pty. Ltd.

