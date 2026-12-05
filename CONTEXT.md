# Open-deskmate / CarlHakim/desktop — Windows Context

> Historical context from the original Windows port. For current architecture and conventions see [AGENTS.md](AGENTS.md); for a map of the repo see [REPO_MAP.md](REPO_MAP.md).

## Project Purpose
The goal of this work is to make the Open Deskmate desktop application build, package, and run reliably on Windows 10/11 (x64). The app must support workspace-based file access, OpenCode agent execution, browser automation via dev-browser, permission prompts, and a usable UI in both dev and packaged `.exe` builds.

## Architecture
- pnpm monorepo
- Desktop package: @accomplish/desktop
- Electron app with:
  - Main process (task management, PTY, OpenCode adapter)
  - Renderer (React UI)
- OpenCode CLI executed via node-pty
- Skills system including:
  - dev-browser
  - file-permission MCP
- Packaged artifacts:
  - `apps/desktop/release/win-unpacked/OpenDeskmate.exe`
- Bundled Node is required for packaged runtime

## Key Technical Decisions & Fixes
### UI / UX
- Identified that packaged builds were executing tasks but not navigating to the Execution page.
- Fixed by auto-routing to `/execution/:id` on task creation.
- Added fallback “Open task” button if navigation fails.
- Fixed nested `<button>` issue in Debug panel header that caused React hydration warnings and broken rendering.

### Windows Compatibility
- Replaced macOS/Linux shell assumptions:
  - Removed `bash` usage on Windows.
  - Updated dev-browser startup to use `npx tsx` and Windows-safe commands.
- Updated PTY invocation:
  - PowerShell requires `&` when executing `.cmd` or quoted commands.
  - Added detection when PTY exits without producing stdout/stderr.
- Ensured `build:unpack` does the same preparation as Windows builds:
  - Download bundled Node
  - Install dev-browser and permission skill dependencies

### Workspace Handling
- Originally there was no workspace picker and the workspace had to be named in the prompt.
- Build Mode now has a workspace folder picker, and Settings has workspace defaults.
- File access is restricted to the declared workspace.

## Constraints & Invariants
- Windows-first behavior; no mac-only assumptions.
- PowerShell is the primary shell.
- Workspace sandboxing must be preserved.
- Stable LLM models are required; preview models may hang silently.

## State at the End of the Port
- `pnpm dev` works on Windows.
- Packaged `OpenDeskmate.exe` launches and accepts prompts.
- Tasks are created, saved, and visible in the sidebar.
- Execution page opens automatically.
- File operations (list/create/edit) work.
- Browser automation was failing due to missing server startup; Windows fixes were added and are under verification.

## Open Questions at the End of the Port
- Validate dev-browser behavior in a clean Windows environment.
- Confirm bundled Node and skill installs are reliable without dev tooling.
- Improve surfaced error messages for PTY failures.
- Finalize installer/portable `.exe` output and document build artifacts.
