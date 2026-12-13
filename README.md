# App Hub

App Hub is a unified local launcher and web UI for applications on Volume `F:`.

## Quick Launch (No CLI)

1. Open the `App Hub` shortcut on your Desktop or Taskbar (`F:\App-Hub\AppHubLauncher.exe`).
2. App Hub starts its local server in the background with no terminal window and opens `http://localhost:8088/`.
3. Click **Start All** to start every local webapp on Volume `F:`, or click **Start** / **Start & Open** on any single card.
4. Click **Stop** or **Stop All** to shut down local servers, **Logs** to inspect live output, and **Scan F:** to register newly added webapps on Volume `F:`.

## Files

- `server.js`: Zero-dependency Node.js HTTP server, process manager, and Volume `F:` scanner.
- `apps.json`: Stored application list and local launch commands.
- `AppHubLauncher.exe` (source: `AppHubLauncher.cs`): Silent Windows launcher with custom icon (`AppHub.ico`).
- `launch-app-hub.ps1`: Equivalent PowerShell launcher script (`-StartAll` supported).
- `public/`: Web UI (`index.html`, `app.js`, `styles.css`).

## Environment Variables

- `PORT`: Listening port (default: `8088`).
- `HOST`: Bind address (default: `127.0.0.1` locally; `0.0.0.0` in Docker).
- `SCAN_ROOT`: Drive or folder scanned by **Scan F:** (default: `F:\`).
- `DATA_FILE`: Path to `apps.json` (default: `./apps.json`).
- `ADMIN_TOKEN`: Optional bearer token for write and process actions.
