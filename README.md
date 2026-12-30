# My Doc

My Doc is a local-first workspace for documents and Markdown. It combines a file explorer, a Markdown editor and reader, full-text search, tabs, tags, links and backlinks, all in one calm interface with light and dark themes. It works on phones, tablets and desktops.

Your documents stay plain Markdown and text. Everything My Doc adds, like tags and links, is read from the files themselves, so exporting a workspace loses nothing.

## Features

**Files and folders**

- File tree with create, rename, move (drag and drop or dialog), duplicate, favorites and sorting by name, date, type or size.
- List and grid folder views. The tree is virtualized, so workspaces with thousands of files stay responsive.
- Trash with restore, permanent delete, and undo for destructive actions.
- Several workspaces, each stored separately.

**Writing and reading**

- A CodeMirror 6 editor with Markdown highlighting, find and replace, a formatting toolbar (headings, lists, checklists, links, tables, equations) and shortcuts, a monospace or sans-serif font, optional line numbers, word wrap and tab size.
- Type `/` for a block menu (headings, lists, checklists, callouts, tables, code, diagrams, math, a table of contents, today's date…), filtered as you type.
- A visual table editor: add, move, delete and align rows and columns; the result stays plain Markdown.
- Edit, Split and Preview modes per document, plus Focus mode, Reading mode and optional typewriter scrolling.
- Two documents side by side (`Alt+\`, or "Open to the side" on any file or tab), both editable, including the same document on both sides. `Alt+O` moves between them.
- `==Highlight==` marks text in the editor, the preview and rich editing (Highlight button in the ribbon, or Ctrl/Cmd + Shift + H; `/highlight` in the block menu).
- The preview supports GitHub-style Markdown: tables, task lists (clickable), footnotes, KaTeX math, Mermaid diagrams, syntax-highlighted code with a copy button, and YAML front matter.
- Paste or drop an image into a document to save it in an `assets/` folder next to the document and link it.
- Plain-text and code files open in the same editor. Images show a preview. PDFs and other binary files show an info panel with download, and PDFs and images can open in a new tab.
- An outline for every kind of file: headings with their level and section size (Markdown, text, Word), bookmarks or pages (PDF), sheets (Excel), tables or columns (sheet view, CSV) and functions and classes (code). It folds, filters long outlines, follows what's on screen, and jumps on click. The Info tab shows words, characters, lines and reading time.
- Sheets like Google Sheets: a tab bar under every spreadsheet (Excel workbooks have real tabs: add, rename by double-click, duplicate, delete with a confirmation, reorder by dragging or Alt+Shift+Arrows, tab color; undo covers all of it). Fill and text colors for cells, whole rows and whole columns from the toolbar (palette, "none", recent and custom colors; click a row number or column letter to select it, or Shift+Space / Ctrl+Space). Colors are saved inside Excel files; CSV, TSV, UNL and Markdown files can't hold them, so they are saved with the document in My Doc and carried into an Excel workbook when you convert. Those formats hold one sheet: "+" offers to make a workbook from the file.
- Table row height like a spreadsheet: Default (one line per row), Normal (up to 3 lines), Medium (up to 6) or Full, from the Rows button on any table, the sheet toolbar or Settings. Click a row to see all of it.
- Front matter shows as a properties table above the rendered document. Callouts (`> [!NOTE]`, `> [!WARNING]`…) render with a title.
- Audio and video open with playback controls when the device supports their codec. PowerPoint and OpenDocument files have text-only previews. Unknown binary formats show file details, a bounded hexadecimal preview, and an unchanged original download.
- Click an image in the preview to zoom, open it full size, copy or download it.

**Saving and history**

- Autosave while you type (the delay is configurable), with retries if a write fails.
- Unsaved edits are kept as a recovery draft when the tab closes or crashes, and restored on the next launch.
- My Doc works in one browser tab at a time, so two tabs can never overwrite each other. A second tab offers **Use here**, which saves everything in the first tab and hands over.
- Version history: a snapshot is taken after a 5-minute pause in editing (up to 50 per document), with a line diff and one-click restore. Name a version ("Sent to client") and it is always kept.

**Finding things**

- Quick open (Alt + S) with fuzzy matching on names, paths and tags, ranking exact and prefix matches first and documents you open often or recently higher.
- Full-text search (Ctrl/Cmd + Shift + F), also **inside PDF, Word, Excel, PowerPoint and OpenDocument files**, with highlighted snippets and filters by type, folder, tag and date modified. Results say which page, slide or sheet and row they are on, and open there. Exact words come first, then other forms (policies → policy); likely typos are listed below as close matches. Accents, curly quotes and number grouping (1,234.50) don't matter. Files are read in the background once and the text stays on the device. Scanned pages (no text layer), locked files and files over 100 MB are only found by name; legacy .doc and .ppt too.
- Search operators: `"exact phrase"`, `-exclude`, `tag:idea` (or `#idea`), `folder:Projects`, `type:pdf` (or word, excel, slides, md…), `modified:week`, `created:2026-10`, `modified:>2026-09-01`.
- Command palette (Ctrl/Cmd + K or Ctrl/Cmd + Shift + P) for every command.
- Saved searches: star a search to keep it above the search page, with operators included, and run it with one click.
- Home screen with recent documents, favorites and quick actions, and a Writing card: words today against a daily goal (Settings → Writing), the streak, and a 26-week chart. It counts words you add while editing, not imports or long pastes, and stays on the device. A **Getting started** card lists five first steps and ticks them off as you do them (write, link, search, star, install).
- Writing sprints: start a 15, 25 or 45-minute sprint from the Writing card or the command palette. A timer counts the words you write and reports the result at the end.

**Knowledge**

- Relative Markdown links (`[x](./notes/a.md)`) and wiki links (`[[Name]]`, `[[Name#Section]]`, `[[Name|Label]]`) open the target document. Broken links are marked. `![[image.png]]` embeds an image found by name.
- Renaming or moving a document rewrites the links that point to it.
- Backlinks, outgoing links, broken links, related documents and unlinked mentions (with one-click **Link**) appear in the side panel.
- Hovering an internal link in the preview shows a short preview of the target.
- An optional graph view of how documents link (whole workspace or local to one document, filter by folder or tag, zoom, pan, drag, click to open).
- Daily notes: Ctrl/Cmd + Shift + D opens today's note, creating it in a configurable folder.
- **AON**, the assistant (needs an AI key in Settings): type `@aon` and a request anywhere in a document and press Enter for a streamed suggestion you accept or discard; a sparkle menu in the editor ribbon rewrites a selection (shorter, translate, checklist…); a chat panel (Ctrl + J) finds and answers from your notes with sources and can create notes with reminders; an `AON.md` file holds what AON remembers, and `private: true` in a folder's `AON.md` keeps AON out of that folder. Meeting minutes, tidy-up (a reviewable list of moves, names and tags, with undo), capture (paste messy text, get a filed document), link suggestions and a daily brief are also in. Notes on a call: AON joins a Teams, Google Meet or Zoom call by link, or listens on this device, and saves the summary, key moments, tasks and transcript. An Ask AON button in sheets (explain or write formulas, clean a column, categorize rows, with a before/after review), a microphone for dictation, and Private mode (a model running on your own computer, such as Ollama, so nothing leaves it) are in too. AON never edits documents without your Accept or review. Details and limits: [docs/AON.md](docs/AON.md).
- **Notes** (a Google Keep-style space, sidebar → Notes): colored cards in a masonry grid or a list, a "Take a note…" box, checklists (checked items collapse under "completed"), pictures (pick or paste), pin, archive, Trash, labels, reminders, drag to reorder, select several notes, and search with Lists / Images / Reminders / Color filters. Alt + K opens a quick note from anywhere and Alt + Shift + K a quick checklist. Notes are ordinary Markdown files in a top-level `Notes` folder (look and state in front matter, labels as `tags`), so search, tags, backup, history and export work on them like any other document. Reminders show while My Doc is open (a toast, and a system notification if you allow it); nothing can ring while the app is closed. Not included: sharing and collaborators, voice notes, drawings, location reminders, and Keep import.
- Aliases: list other names in front matter (`aliases: [Setup, Onboarding]`) and `[[Setup]]` opens the document. Aliases complete after `[[`, find the document in search, and count as backlinks. A file name always wins over an alias.
- **Table** (sidebar → Table): every Markdown document as a row with status, tags, due date and task progress. Sort, filter, group by status or folder, and change a cell in place. `status`, `tags` and `due` are written to the document's own front matter; the rest of it, comments included, stays as it was.
- **Board** (sidebar → Board): tasks in sprints. A sprint is one week, two weeks, a month or any dates; the board shows only its tasks, as To do, In progress, Waiting and Done. **Backlog** (the switch at the top) holds every open task that has no sprint, beside the open sprints: drag a task or use its Move menu. Finishing a sprint asks where unfinished tasks go: another sprint or the backlog. A task's sprint is a tag on its own line (`#sprint/3`), and the sprints are listed in `Sprints.md`, so both are ordinary text. A task's … menu edits its words, deletes it (with Undo) or changes its project.
- **Projects**: one sprint holds the tasks of all your projects, and the board can show one of them. Pick a project beside the box that adds a task; the first time, you also name your team. Tasks are then kept in folders: team, sprint (or Backlog), project, for example `Doerwise/Dec 31 to Jan 6/DeepDopple/Tasks.md`. A task moves to the right folder when its sprint changes. Tasks you write in other documents, such as a spec, are planned the same way but stay where they are.
- **Calendar** (sidebar → Calendar): dated tasks and documents on the day they are due. Drag one to another day, or pick a day to see its list and open or create its daily note.
- Documents by status (Table → By status): the same documents as cards in a column per status. The change is written to `status` in the document.
- **Tasks** (sidebar → Tasks): every `- [ ]` line from every document, by date or by document. Tick it, change its date, or drag it onto a day, and that line changes in its document. New tasks go to today's daily note. Dates use the Obsidian Tasks form, `📅 2027-01-31`. Typed dates work ("Pay rent friday every month"), and ticking a repeating task (`🔁 every month`) adds the next one. Checklists in Notes do not repeat.
- In a document: comments on selected text with a Comments panel (saved in the file as `==text==%%note%%`, no authors or replies), `@friday` or `@12 jan` for a date, move a selection to a new document with a link left behind, and save a selection as a reusable block that the "/" menu then offers.
- More → Tools: compare two documents, an emoji icon (the `icon:` property), a slideshow (a new slide at each `---`, or at each large heading), and read aloud with the device's voices.
- Tags from `#tag` in text or `tags:` in front matter, with a tag browser. You can add, remove and rename tags across documents.
- Twelve built-in templates (meeting notes, bug report, technical design, software architecture, and others), plus your own: any Markdown file in a top-level `Templates` folder, or **Save as template** from a document.

**Import and export**

- Import files, whole folders or zip archives, by picker or drag and drop. Folder structure is kept, `.git` and `node_modules` are skipped, and name conflicts can be replaced, skipped or kept as copies.
- In Chrome, Edge and the Windows desktop app, files imported with the Files… or Folder… picker or dropped in stay linked to the original file: every save of a text file is also written back to it (the browser asks once for permission), and changes made to the file in another app show up in My Doc within seconds. If the document also has edits that aren't in the file, nothing is overwritten: "Changed on disk" lets you load the disk version or keep yours. Word and PDF files are refreshed from disk but never written; an Excel file edited in My Doc is written back after you agree once per file, because fonts, bold text, borders and frozen panes in it would be lost. A linked folder syncs both ways (Settings → Folders on disk): files you add, rename, move or put in Trash here change on the computer too. Nothing there is ever replaced, a file is deleted only if Trash holds the same contents, and folders linked before this existed ask first. Empty folders and renames that only change letter case stay in My Doc. Other browsers keep the edited copy in My Doc; export it to save it back.
- Any text file opens in the editor, including dotfiles and unfamiliar extensions.
- Export a document as Markdown, plain text, standalone HTML, or PDF (a real PDF file; the print dialog stays available for non-Latin text). Export a folder or the whole workspace as a zip.
- Automatic daily backup (Settings → Storage & backups, and asked once at start): an encrypted copy (AES-256, with your password) of the open workspace on every day you use My Doc and something changed, always to the one folder you picked. Without the password nobody can open it. Chrome and Edge may ask for a click after a restart. The last 7 backup days and one a month for a year are kept. Firefox, Safari and the phone apps can't write files on their own, so they remind you weekly to download a zip. "Restore a backup" opens a backup as a new workspace. Trash, version history (named versions too) and favorites are not in a backup, and one holds at most 4 GB or 65,000 files.
- Publish a folder or the whole workspace as a **website** (.zip): one page per document, links and images rewritten for the web, and a home page that lists and searches every page. Upload the zip to any static host. Links to documents outside the published folder are dropped.
- **Share as image**: turn a selection (or the paragraph at the caret) into a picture for a chat or a post, in light, dark or accent style, with an optional "Made with My Doc" line. Copy it or save a .png.
- **Web clipper**: a bookmarklet (Settings → Web clipper) saves the page you are reading, and any selected text, as a note in an `Inbox` folder with the source address and date. If My Doc is already open in another window, that window saves it.

**Offline and install**

- After the first visit the whole app loads without a network connection. It can be installed as an app (from the browser's install button or **Install My Doc as an app** in the command palette). When a new version is downloaded, a toast offers to reload.

**Interface**

- Tabs with pinning, drag reordering, close others / to the right, reopen closed tab, and session restore.
- A layout for each screen size: a bottom navigation bar on phones, a drawer on tablets, and resizable side panels on desktop.
- Light, dark and system themes, with a one-click toggle in the sidebar; comfortable or compact density; adjustable font size and reading width.
- Keyboard shortcuts for everything, chosen so none clash with the browser's own keys. Press **Ctrl/Cmd + /** to see and search the full list.

## Where your data lives

Everything is stored in your browser's IndexedDB on this device. Nothing is uploaded unless you choose to share a document (an optional Google sign-in, see [docs/SHARING.md](docs/SHARING.md)); there is no automatic sync. My Doc asks the browser for persistent storage so data isn't evicted under storage pressure. To back up or move a workspace, export it as a zip from Settings.

## Getting started

Requires Node.js 22 or later.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in dist/
npm run preview    # serve the production build
```

Desktop (Windows, macOS, Linux) and mobile (Android, iOS) apps are built from the same code; see [docs/APPS.md](docs/APPS.md).

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for tests and tooling, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the code is organized.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Development](docs/DEVELOPMENT.md)
- [Desktop and mobile apps](docs/APPS.md)
- [Security](SECURITY.md)
- [Contributing](CONTRIBUTING.md)
- [Engineering brief](docs/ENGINEERING_BRIEF.md): the original plan and decisions

## Not yet built

These are planned and are not in the app today: opening a folder on disk as a live workspace (new files and changes made outside My Doc, through the File System Access API or a folder-backed store in the desktop app), cloud storage and automatic sync, comments with authors and replies, sharing of non-text files, a Typora-style live preview editing mode, configurable shortcuts, and AON features beyond what [docs/AON.md](docs/AON.md) lists: capture from photos and PDFs, "what changed" summaries, `@aon` in rich view and notes, and a model that runs inside the browser itself. The AI key settings and a metered default key are described in [docs/SHARING.md](docs/SHARING.md).
