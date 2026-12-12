# App Hub

App Hub is a web UI that shows hyperlinks with application names for a 24/7 server.

## Features

- Displays each application name as a clickable hyperlink in grid or list view.
- Saves all edits from the web UI directly to `apps.json`.
- Checks the online status and latency of each hosted URL from the server.
- Filters applications by category or search text (`/` or `Ctrl+K`).
- Supports dark and light themes, JSON export, JSON import, and optional `ADMIN_TOKEN` write protection.
- Uses zero external packages.

## Quick Start with Node.js

1. Open a terminal in the `app-hub` folder.
2. Start the server:

```bash
node server.js
```

3. Open `http://localhost:8088` in a browser.

## Environment Variables

- `PORT`: Listening port (default: `8088`).
- `HOST`: Bind address (default: `0.0.0.0`).
- `DATA_FILE`: Path to `apps.json` (default: `./apps.json`).
- `ADMIN_TOKEN`: Optional password token for saving changes through the web UI.

## 24/7 Deployment with Docker

1. Open a terminal in the `app-hub` folder.
2. Run Docker Compose:

```bash
docker compose up -d --build
```

Docker keeps the container online with `restart: unless-stopped` and stores `apps.json` in `./data/apps.json`.
