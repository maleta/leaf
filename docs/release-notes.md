![Leaf](https://raw.githubusercontent.com/maleta/leaf/main/docs/demo.gif)

Leaf opens a Markdown file straight from Finder and renders it instantly, with an optional split-screen editor.

### What's new

- **New Markdown page.** Text keeps to a readable column on a plain background. Long code and wide tables use the margin when they need it. Headings, lists, tasks, quotes, tables and code have a new style, and `⌘+` scales all of them.
- **Find and replace.** `⌘F` finds text in the rendered view, in the editor and in JSON trees. `⌥⌘F` adds a replacement. `⇧⌘F` finds and replaces in all open files. The shortcuts are the same as in Sublime Text.
- **New files.** `⌘N` opens an empty file in the editor. New Window is now `⇧⌘N`.
- **Session restore.** Leaf opens with the windows and tabs from the last time, and unsaved text is kept.
- **Window tabs.** Leaf windows can be tabs of one macOS window. `⌘1`…`⌘9` select a file tab, and `⌥⌘1`…`⌥⌘9` select a window tab.
- **Split view.** You can drag the line between the editor and the preview. It stops in the middle, and each file keeps its own width.
- **No network access.** Leaf blocks all its network requests, so remote images in a document do not load. Web and mail links still open in your browser or mail app.
- **No history.** Leaf stores the paths of open tabs and your unsaved text, to restore them at the next start. When you close a tab, Leaf removes both.

### Security

- Scripts, frames and forms in a Markdown document do not run. Before, a document could run a script file from your disk, and this script could read your files.

### Fixes

- macOS no longer reports the downloaded app as damaged.
- `⌘Z` after a change of tab no longer puts the text of the previous file into the current one.
- `⌘S` no longer writes over a change from another program that you have not seen.
- `⌘R` asks before it discards unsaved edits.
- A file with Windows line endings keeps them, and it is no longer marked as edited when you open it in the editor.
- Leaf does not save over a file that is not UTF-8. Before, a save damaged letters such as `č` and `š` in such a file.
- If Leaf cannot open or save a file, it shows a message.
- Line numbers above 99 are readable.

### Install

Requires macOS 13 (Ventura) or newer on Apple silicon. The DMG is arm64 only, there is no Intel build.

Download the DMG below and drag **Leaf** to Applications.

The build is ad-hoc signed but not notarised, so the download is quarantined. On macOS 13 and 14 the first launch needs a right-click on **Leaf** → **Open**. From macOS 15 on that bypass is gone: open it once, then go to System Settings → Privacy & Security and click **Open Anyway**.

To make it the default for Markdown: right-click any `.md` file → **Get Info** → **Open with** → *Leaf* → **Change All…**
