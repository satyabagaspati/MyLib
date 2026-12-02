<div align="center">
  <img src="static/img/mylib-logo.svg" alt="MyLib Logo" width="84" height="84" />
  <h1>MyLib</h1>
  <p><strong>Local Windows PDF Library &amp; Immersive Reader Studio</strong></p>
  <p>
    <img src="https://img.shields.io/badge/Python-3.10%2B-blue?style=flat-square&logo=python&logoColor=white" alt="Python 3.10+" />
    <img src="https://img.shields.io/badge/Platform-Windows-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Platform Windows" />
    <img src="https://img.shields.io/badge/Storage-Local%20SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="Local SQLite" />
    <img src="https://img.shields.io/badge/License-MIT-c6f432?style=flat-square" alt="MIT License" />
  </p>
</div>

**MyLib** is a fast, local-first Windows PDF ebook manager and reader built with Python, SQLite, and PDF.js. It keeps all your books, highlights, quote notes, and bookmarks private on your machine—with an Obsidian Bento Glassmorphism dark theme, a clean light theme, and zero external cloud accounts.

---

## Screenshots

### Library Dashboard (Dark Obsidian Theme)
![MyLib Dashboard Dark](docs/screenshots/dashboard-dark.png)

### Two-Page Spread Reader & Highlights
![MyLib Reader Two-Page Spread](docs/screenshots/reader-two-page.png)

### Annotations, Highlights & Notes Hub
![MyLib Annotations Hub](docs/screenshots/annotations-hub.png)

### Light Theme
![MyLib Dashboard Light](docs/screenshots/dashboard-light.png)

---

## Key Features

- **100% Local & Private Storage** — Built on Python's HTTP server and local SQLite (`storage/database.db`). Your PDFs and reading data stay completely on your PC.
- **Native PDF.js Reader with Single & Two-Page Spread View** — Switch seamlessly between 1-page scrolling and 2-page side-by-side spread (`D`), zoom presets or custom zoom percentage input, fit-to-width, 10-page jumps, and fullscreen (`F`).
- **Crisp Stabilo Text Highlights (`mix-blend-mode: multiply`)** — Select any text on a PDF page to apply translucent Yellow, Mint Green, Sky Blue, Lavender Violet, or Pastel Pink highlights without washing out underlying black text ink.
- **One-Click Quote Note Capture** — Turn any selected passage into a structured `Quote` note paired with automatic Pastel Pink (`#fbcfe8`) text highlighting.
- **Bookmarks, Color-Coded Collections & Reading Progress** — Organize books into custom collection folders, favorite key titles, track percentage progress rings, and inspect per-book or global annotation hubs.
- **Markdown Export (`.md`)** — Export highlights, notes, and bookmarks for a single book or your entire library as clean Markdown summaries.
- **Silent Windows Launcher & Desktop Shortcut Support** — Launch directly via `Start_MyLib.bat` without a lingering terminal window (`static/launcher.vbs`), or generate a custom-icon `MyLib.lnk` shortcut with `Create_Shortcut.bat`.

---

## Quick Start (Windows)

### Prerequisites
- **Python 3.10+** installed and added to `PATH`

### 1. Clone the Repository
```bash
git clone https://github.com/satyabagaspati/MyLib.git
cd MyLib
```

### 2. Install Dependency
```bash
pip install -r requirements.txt
```
*(Uses `pypdf` for automatic PDF page-count extraction.)*

### 3. Run MyLib
Double-click **`Start_MyLib.bat`** (auto-starts the background server and opens `http://127.0.0.1:8765` in your browser), or run manually from terminal:
```bash
python app.py
```

### Optional: Create Custom-Icon Desktop & Folder Shortcut
Run **`Create_Shortcut.bat`** to generate `MyLib.lnk` inside the repository folder and on your Windows Desktop using the included `static/img/mylib-logo.ico`.

---

## Keyboard Shortcuts (Reader Mode)

| Shortcut | Action |
| :--- | :--- |
| `←` / `→` | Previous / Next page |
| `D` | Toggle **1-Page / 2-Page Spread** view |
| `F` | Toggle Fullscreen |
| `H` | Open Highlights drawer tab |
| `N` | Open Notes drawer tab |
| `B` | Open Bookmarks drawer tab |
| `+` / `-` | Zoom In / Zoom Out |
| `Esc` | Close active modal or exit Reader |

---

## Project Structure

```text
MyLib/
├── app.py                   # Python backend & REST API + SQLite database setup
├── requirements.txt         # Python dependency (pypdf)
├── Start_MyLib.bat          # Windows launcher (silent server + browser launch)
├── Create_Shortcut.bat      # Generates MyLib.lnk shortcuts with custom icon
├── static/
│   ├── index.html           # Main dashboard & immersive PDF reader UI
│   ├── launcher.vbs         # Silent Windows VBS wrapper for background execution
│   ├── css/style.css        # Obsidian Glassmorphism & Light themes
│   ├── img/                 # MyLib SVG & Windows ICO brand assets
│   └── js/
│       ├── app.js           # Dashboard, upload/import, collections & Annotations Hub
│       └── reader.js        # PDF.js canvas rendering, highlights, notes & bookmarks
└── docs/screenshots/        # UI preview images
```

---

## Data Storage & Privacy

Personal PDFs, extracted cover thumbnails, and the SQLite database live inside the local `storage/` folder, which is ignored by `.gitignore` so personal files and reading history are never committed to version control.

---

## License

Released under the [MIT License](LICENSE).
