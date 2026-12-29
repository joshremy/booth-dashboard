<p align="center"><img src="docs/icon.png" width="128" height="128" alt="Booth Dashboard app icon"></p>

# Booth Dashboard

A touch dashboard builder for **Bitfocus Companion**. You design buttons, faders, dials, meters and text displays on a canvas. Each one controls a button you've already made in Companion, picked by **page / row / column**. Any iPad (or other device) on the network can open the dashboard by its address and use it as a remote control.

It runs on a Mac with Node.js and has no other dependencies.

> **Independent project.** Booth Dashboard is not affiliated with, sponsored by or endorsed by Bitfocus AS. “Bitfocus” and “Companion” are used only to describe what it works with. It was built with AI assistance.

![The dashboard on an iPad](docs/screenshots/operate-ipad.png)

## What it does

- **Design touch control pages** in a browser-based editor: buttons, faders, dials, switches, meters, text, images, status boards, checklists, webpages, NDI video, PTZ camera controls and PTZ auto tracking, with several visual styles.
- **Control Companion from them:** buttons press Companion buttons (by page / row / column), faders and dials write Companion variables, and widgets can show Companion's live button pictures, feedbacks and variables.
- **Use any iPad or browser on the network as a remote:** open the dashboard's address, add it to the Home Screen, and it runs full-screen like an app. Every screen stays in sync.
- **Manage the screens** from the editor: see what each one shows, send them to a page, lock them with a PIN, dim them when nobody is using them, and limit what operators can change.
- **Schedule changes** with Automation, and **let Companion control the screens** through the included Companion module.

## Contents

[Downloading](#downloading-a-release) · [Updating](#updating) · [Installing from source](#installing-from-a-fresh-copy) · [Starting it](#starting-it) · [Connecting it to Companion](#connecting-it-to-companion) · [Using it on an iPad](#using-it-on-an-ipad) · [Widgets](#widgets) · [Auto tracking](#ptz-auto-tracking) · [Screens](#screens) · [Screen lock](#screen-lock) · [Automation](#automation) · [Controlling it from Companion](#controlling-booth-dashboard-from-companion) · [Known limitations](#known-limitations) · [License](#license)

---

## Downloading a release

The easiest way to get it is the ready-built app from this repository's **Releases** page. It has everything inside it, including its own copy of Node.js, so there's nothing else to install.

1. Download `Booth-Dashboard-<version>.dmg` and double-click it. A window opens with two steps.
2. Drag **Booth Dashboard** onto the **Applications** folder, following the arrow.
3. Double-click **Finish installing** in the same window and follow its steps: it shows the one Terminal command to paste (with a **Copy** button) and why it's needed (see **The macOS security warning** below). Then eject the disk image and open Booth Dashboard from Applications.

**Requirements for the download:** a Mac running **macOS 13.5 (Ventura) or later**, Apple silicon or Intel (the Node.js inside the app needs 13.5). Companion, the screens and NDI are as listed under **Installing from a fresh copy** below.

**Where your data goes:** the app keeps your dashboard, settings (including the PINs), backups and log in `~/Library/Application Support/Booth Dashboard` (choose **Show Data Folder** in its menu). Replacing or updating the app doesn't touch them.

**The Companion module** is attached to each release as `booth-dashboard-companion-module-<version>.tgz`. It's also inside the app: choose **Save Companion Module…** in its menu, or **Download module** in **Settings → Companion** (which also shows whether Companion's copy is up to date).

**Already running Booth Dashboard from its project folder** (built from source, in `~/Desktop/Booth Dashboard`)? The first time the downloaded app runs, it copies your dashboard, settings and backups from `~/Desktop/Booth Dashboard/data` (macOS may ask whether it can look in your Desktop folder). The old folder isn't changed, so check everything looks right before you delete it. If you used **Launch at Login**, it switches over to the downloaded app. Run only one of the two at a time. If your old folder was somewhere else, quit the app and copy the contents of its `data` folder into the folder **Show Data Folder** opens, or use **Settings → Network and backup → Export / Import**.

### The macOS security warning

**Booth Dashboard isn't signed with an Apple Developer ID or notarized by Apple.** Its own parts are only "ad-hoc" signed, which proves the files haven't changed since they were built but doesn't say who built them. (The Node.js inside it keeps its official signature from the Node.js Foundation.) So the first time you open a downloaded copy, macOS blocks it with a message like *"Apple could not verify 'Booth Dashboard' is free of malware…"* or *"'Booth Dashboard' is damaged and can't be opened."* The app isn't damaged. macOS has marked it as downloaded from the internet (quarantined), and it won't open apps from developers Apple doesn't know.

**To fix it, run this once in Terminal** after dragging the app into Applications:

```bash
xattr -dr com.apple.quarantine "/Applications/Booth Dashboard.app"
```

1. Open **Terminal** (in Applications → Utilities, or search for it with Spotlight: ⌘-Space, then type Terminal).
2. Paste the command above and press **Return**. It prints nothing if it worked.
3. Open **Booth Dashboard** from Applications as normal.

This removes the quarantine mark from the app only, so macOS stops blocking it. You only need to do it once per download. Updates installed with **Check for Updates** (below) don't need it, because the app downloads them itself. Only run it for a copy you downloaded from this repository's Releases page.

**Without Terminal:** after the warning appears, click **Done** (not **Move to Trash**), go to **System Settings → Privacy & Security**, scroll down to **Security** and click **Open Anyway** next to the message about Booth Dashboard. If the warning keeps coming back, use the Terminal command instead.

**If you'd rather not trust a download**, build it yourself from the source (below). A copy you build on your own Mac never gets the mark, so macOS opens it without a warning.

## Updating

From version 1.1.0 on, Booth Dashboard updates itself. (Going from 1.0.0 to 1.1.0 is the last time you need to download it by hand.)

- **Settings → Updates** shows the version you have, when it last checked, and a **Check for Updates** button. **Check for Updates…** in the menu bar menu opens it too.
- **Check for updates automatically once a day** is on to start with. Turn it off there if you'd rather check yourself.
- When a new version is on the Releases page, a pop-up offers it the next time you're in Edit mode on the dashboard computer, with what's new. It never pops up on screens in Operate mode or on iPads. The menu bar menu also shows **Update to … Available…**.
  - **Install & Restart** downloads the new `.dmg` from GitHub, checks it against GitHub's checksum and its signature, puts the new app where the old one was, and reopens Booth Dashboard (quietly, in the menu bar). Open screens reconnect and reload by themselves. There's nothing to drag and no Terminal command to run, because macOS only quarantines files a browser downloads. Your dashboard and settings aren't touched.
  - **Later** asks again next time. **Skip This Version** stops the pop-up for that version (you can still install it from Settings → Updates).
- **If it can't install**, it tells you why and offers **Open Download Page**. For example: the app isn't in a folder your Mac user can change, or it was opened straight from the disk image. If the swap fails partway, the old app is put back and reopened. Details go in `update.log` in the data folder.
- **The source version** (run with `node server.js` or built with `mac/build.sh`) can check for updates but not install them. Update it with `git pull`.
- **The Companion module** inside Companion isn't updated for you. **Settings → Companion** shows the module version that comes with this release and the one Companion is using; if Companion's is older, press **Download module** (or choose **Save Companion Module…** in the menu bar menu) and import it in Companion.

## Installing from a fresh copy

**Requirements:**
- **The dashboard computer:** a Mac running **macOS 12 (Monterey) or later**, Apple silicon or Intel.
- **[Node.js](https://nodejs.org) 18 or later** (22.20 or later to build the Companion module). Use the installer from nodejs.org or Homebrew; the menu bar app looks for `node` in `/usr/local/bin`, `/opt/homebrew/bin` or your shell's `PATH`.
- **Apple's command line tools** to build the menu bar app and the NDI helper: run `xcode-select --install` in Terminal (full Xcode works too).
- **[Bitfocus Companion](https://bitfocus.io/companion) 4.x or later**, on the same computer or on the network, with its HTTP API turned on. The live button pictures also use its Satellite API; the included Companion module needs a Companion version that runs Node 22 modules.
- **Screens:** an iPad with iPadOS 16 or later (Safari), or any up-to-date browser on the same network.
- **Optional:** the free NDI runtime (NDI Tools or the NDI SDK) for NDI video and NDI PTZ cameras.

1. **Get the code:** `git clone <this repository's address>`, then `cd` into the folder.
2. **Build the menu bar app:** `zsh mac/build.sh`. This puts the program inside `Booth Dashboard.app` (it isn't kept in git), and also builds the auto tracking helper, `bin/person-detect` (`zsh vision/build.sh` rebuilds just that).
3. **Build the NDI helper** (only for NDI video widgets): `zsh ndi/build.sh`. This makes `bin/ndi-bridge`. Viewers also need the free NDI runtime from ndi.video on the dashboard computer.
4. **Start it:** double-click `Booth Dashboard.app`, or run `node server.js` in the folder (add `--open` to open the editor; press Ctrl+C to stop it). The editor is at `http://localhost:8080`.
5. **Set it up:** the first run creates a `data` folder with blank settings and an empty dashboard. Open **Settings** to point it at Companion (**Companion**) and to set a lock PIN and edit PIN (**PINs**). Nothing in `data` is ever committed (it's in `.gitignore`); `settings.example.json` shows what its settings file holds.
6. **The Companion module** (optional, lets Companion control the screens): in the `companion-module` folder run `npm install`, then `npm run package`. Import the `booth-dashboard-<version>.tgz` it makes into Companion (see **Controlling Booth Dashboard from Companion**).

Built this way, `Booth Dashboard.app` stays in the project folder and runs the server (`server.js`) and your own Node.js from there, keeping its data in the folder's `data` folder. It's built and ad-hoc signed on your own Mac, so macOS opens it without a warning.

**Building the standalone app and disk image** (what the Releases page has): run `zsh mac/package.sh`. It builds the menu bar app and NDI helper, packages the Companion module, downloads the official Node.js builds for Apple silicon and Intel from nodejs.org (checking them against nodejs.org's published checksums), puts it all inside one app, and makes a `.dmg`. Everything goes in the `build` folder, which isn't kept in git. A copy you send to another Mac gets the same security warning as a download; see **The macOS security warning** above.

**Releases are built by GitHub.** When `main` gets a version in `package.json` that has no release yet, the **Release** workflow (`.github/workflows/release.yml`) runs `mac/package.sh` on one of GitHub's Macs and publishes `v<version>` with the `.dmg`, the Companion module `.tgz`, and the notes in `release-notes/<version>.md`. To release: bump the version, add the notes file, and push to `main`.

## Starting it

| How | What it does |
|---|---|
| **Double-click `Booth Dashboard.app`** (in Applications, or in the project folder if you built it from source) | Starts the server and puts a Booth Dashboard icon (three sliders) in the Mac's menu bar, like Companion does. Opens the editor too (you can turn that off). Double-clicking it again while it's running opens the editor. |
| `Start Booth Dashboard (with log).command` (source version) | Runs it in a Terminal window so you can watch the log. Close the window to stop it. |
| `Stop Booth Dashboard.command` (source version) | Stops the background server the menu bar app started. (For `node server.js` in Terminal, press Ctrl+C.) |

### The menu bar menu

Click the sliders icon in the menu bar:

- **Status**: whether the server is running and for how long, whether Companion is connected, and how many screens are connected. The icon is greyed out while the server is stopped.
- **On the iPad, go to:** the address(es) to type on the iPad. Click one to copy it. **Show QR Code for iPad…** shows a code the iPad's camera can scan.
- **Launch GUI (Editor)**, **Open Operate View**, **Open in Default Browser**, **Open Companion** (opens Companion's own web page).
- **Restart Server / Stop Server / Start Server**, **Show Log** (opens in Console), **Show Data Folder**.
- **Save Companion Module…** (the downloaded app only): saves the Companion module package so you can import it into Companion.
- **Check for Updates…** opens **Settings → Updates** (see **Updating**). When a new version is out, the menu bar icon gets a **red dot** and **Update to … Available…** appears above it. The version you have is shown underneath.
- **Launch at Login**: starts Booth Dashboard quietly in the menu bar when you log in (no editor window).
- **Open Editor When App Starts**: turn off if you only want the menu bar icon when you open the app.
- **Quit Booth Dashboard**: stops the server and removes the icon. iPads lose their connection until it's started again.

If the server crashes, the app restarts it on its own (it gives up after 5 crashes in a minute; check **Show Log**). If you stop it some other way (for example `Stop Booth Dashboard.command`), it stays stopped until you choose **Start Server**.

The menu bar app's source is `mac/BoothDashboardMenu.swift`. Run `mac/build.sh` to rebuild it after changing it, or `mac/package.sh` to build the standalone app.

## Connecting it to Companion

1. **In Companion,** turn on the HTTP API (**Settings → Protocols → HTTP API**). For live button pictures, also allow **Satellite subscriptions** (Settings → Satellite).
2. **In Booth Dashboard,** open **Settings → Companion**. Leave the address blank to find Companion on this computer automatically, or type the address of the computer Companion runs on. The port is Companion's web interface port (8000 unless you changed it). Press **Save changes**; the status at the top turns green when it's connected.
3. **Add controls:** **Companion**, on the left, shows your Companion pages; tap or drag a button onto the canvas. Or tap or drag a widget from **Add** and pick its Companion button (page / row / column) under **Function** on the right. **⌘K** finds any widget, page, setting or command by name.

Faders and dials talk to Companion through custom variables; see **Faders, dials & channel strips → Companion variables** below. To have Companion control the screens instead, install the included module (see **Controlling Booth Dashboard from Companion**).

![The editor](docs/screenshots/editor.png)

## Using it on an iPad

The dashboard computer does the work: it talks to Companion, and every iPad or browser that opens the dashboard's address is a screen showing the same dashboard. A tap on an iPad goes to the dashboard computer, which presses the Companion button; changes in Companion (button looks, variables) come back to every screen straight away. Nothing needs installing on the iPad.

### Opening it on the iPad

1. Make sure the iPad is on the same network as the dashboard computer.
2. In Safari, go to **`http://<the dashboard computer's IP address>:8080`**. The exact address is shown in the editor under **Settings → Screens** (and in Operate mode's ☰ menu, if it offers **Addresses**). It looks like `http://192.168.1.50:8080`.
3. Tap **Share → Add to Home Screen**. Opening it from the home-screen icon (the blue Booth Dashboard icon, named **Booth**) runs it full-screen with no Safari bars, like an app.
   - The first time an iPad or iPhone opens the dashboard in Safari, it shows these steps in a pop-up. **Got it** stops it coming back on that device; **Not now** asks again in a few days. It never shows in Edit mode, over a locked screen, or once the dashboard is opened from the Home Screen.
   - In Safari, the ☰ menu's **Full screen** button reads **Home Screen** and shows the steps again (Safari can't make a page full screen any other way).
   - Added it before 1.5.0? The Home Screen still shows the old icon: press and hold it, choose **Remove App → Remove from Home Screen**, then add it again from Safari.
4. Optional: use iPadOS **Guided Access** (Settings → Accessibility) to lock a wall-mounted iPad to the dashboard.

Other devices open in **Operate mode** (for using the dashboard, not editing it). To stop the iPads from editing, set an edit PIN (**Settings → PINs**) and choose what their ☰ menu offers (see **Locking down the ☰ menu**). To manage them all from the editor, use the **Screens** panel.

Handy URLs:
- `…:8080/?mode=operate` always opens in Operate mode.
- `…:8080/?mode=operate&page=Cameras` opens straight to a page, by page name.

## Adding pages from templates

**＋ Page** offers starter layouts, each scaled to your canvas:
- **Blank**
- **Home screen:** a big glass **System Power** button (hold 1 s → **Power On / Power Off** pop-up → “Are you sure?”), a **Choose Event** button (pop-up with Event 1–4), six generic page buttons (**Page 1**–**Page 6**), the title “Auditorium Booth Dashboard” with “Power up the system, then choose your event” under it, and Companion's clock, on a slow dark **Liquid** background. Each page button already has a **Go to dashboard page** action with no page chosen (“Choose a page…”): pick its page in the Function tab and rename it (tapping one that has no page yet just shows a reminder). It's laid out clear of the iPad's status bar and the ☰ / home buttons. The Companion actions for Power On / Off and each event are left empty for you to fill in (Function tab of each button → that option's actions); rename the events there too. The moving background is the page's own **Page background** setting (click an empty spot on the canvas): change its colors or speed there, or pick Solid or Gradient for a calmer look.
- **Button Grid** (Stream Deck style)
- **Audio Mixer:** 8 strips plus Main, with ON buttons (custom variables `ch1_on` … `ch8_on`, `main_on`) and console faders
- **Video Switcher:** preview/program monitors, bus rows, CUT/AUTO/FTB and a T-bar
- **PTZ Camera:** monitor, joystick, zoom and focus rockers, and 12 presets, already connected to the first NDI camera found
- **Lighting:** 12 scenes, master and house faders, and blackout
- **Streaming & Recording**
- **Presentation:** huge Previous/Next buttons

Tick **Link the buttons to Companion page N** to wire the template's buttons to that Companion page in reading order and give them its names. You can also make them mirror the Companion look. The Button Grid maps row and column exactly.

**Widget style:** under the layouts, choose the skin the new page's widgets come in: Liquid Glass (with Regular or Clear glass), Simple, Analog, Neon or Studio Light, or **As designed** to keep each widget exactly as the layout or preset has it. It starts on your **Style for new widgets** choice (see Widget style skins). Widgets already in the chosen style keep their own colors, so the layouts' green, red and blue buttons stay that way in Simple, while picking Simple for the Home screen turns its glass into the Simple look. It applies to your own presets too, and isn't shown for a Blank page.

### Your own presets

To reuse a page you've built, click an empty spot on its canvas and choose **Save as preset…** on the right (or right-click its page tab → **Save as preset…**). Give it a name and, optionally, a description.

- It appears under **Your presets** at the top of **＋ Page**, on every device. Presets are saved in `data/dashboard.json` and included in its backups.
- A preset keeps everything about the page: widgets, looks, actions, Companion links and the page background. The Companion link checkbox doesn't apply to presets. Choose **As designed** under Widget style to get its looks exactly as saved, or a skin to restyle it.
- Saving with the name of an existing preset replaces it.
- Use the ✎ and 🗑 icons on a preset's thumbnail to rename or delete it. Pages already made from a preset aren't affected.
- If the canvas size has changed since the preset was saved, the layout is scaled to fit.
- Faders and dials with automatic variable names (`Dashboard_Fader_1`, …) get the next free name on the new page, so two pages don't fight over one variable. Names you typed yourself are kept as they are.

## Two modes

- **Edit mode** is where you add, move, resize and style widgets and set what they do. The editor opens in this mode on the computer itself.
- **Operate mode** is for using the dashboard: press buttons and drag faders without moving or changing anything. Other devices open in this mode. Tap the ☰ button in the corner to switch pages, go full-screen, or go to Edit mode. **Page tabs on this screen** puts the page tabs at the bottom, top, left or right, or turns them off. Each iPad remembers its own choice. (Which of these the ☰ menu offers is set in **Settings → Screens → ☰ menu on the screens**; see below.)
- **Home button:** a 🏠 button under ☰ jumps back to the home page (it lights up while you're there). It shows on every screen unless you untick **Show the home button on every screen** in **Settings → Screens**. The **home page** is set there too, with **Make this the home page** in a page's own settings, or by right-clicking a page tab in Edit mode → **Make it the home page** (the first page until you pick one). If the ☰ menu offers **Home button switch and home page** (see Locking down the ☰ menu), each screen can also turn the button on or off and pick its own home page. In Edit mode, faint copies of the ☰ and home buttons (the home one with a dashed ring) sit in the canvas's top-right corner, so you can keep widgets clear of them; they can't be clicked and don't show in Operate mode.
- **Status bar** (**View** in the toolbar; also in **Settings → Canvas** and the canvas right-click menu): shows the iPad's status bar (time, date, Wi-Fi, battery) across the top of the canvas, so you can keep widgets clear of it. Its height, and where the ☰ / home previews sit, come from what the iPad measures about itself in Operate mode (as a Home Screen app the dashboard runs underneath the status bar), so they line up with the real screen. Until an iPad has been in Operate mode it assumes a typical iPad. With **Guides** on, the bottom of the status bar is a snap line too.
- **Page background** (click an empty spot on the canvas → **Background**): **Solid**, **Gradient** (two colors, top → bottom, left → right, diagonal, or a glow from the middle), **Fade** (2–3 colors slowly fading into each other) or **Liquid** (pools of 2–3 colors drifting under flowing “liquid glass” ridges), with a speed for the moving ones (1–60 s per round; double-click the slider for the default). It sits behind every widget, shows on every screen, in the Screens previews and in page presets. **Use canvas color** goes back to the canvas color (**Settings → Canvas**).
- Switch between them with **⌘E** or the ▶ Operate button.
- To stop people editing from the iPads, set an **Edit PIN** in **Settings → PINs**. The computer itself never asks for the PIN.

## Where things are (Edit mode)

![Settings](docs/screenshots/settings.png)

- **Toolbar, left:** adding things (Companion buttons, widgets, **Camera ▾** and **Tools ▾**), then **Undo / Redo** and the editing aids **Snap**, **Guides** and **Status bar**.
- **Toolbar, right (always in view):** **Automation**, **Screens** and **⚙ Settings**, then **▶ Operate**. On narrower screens Automation and Screens show just their icons (hover for their names).
- **On the left**, things to bring in or look up. Tap one again (or «) to close it and give the canvas the space; on an iPad it floats over the canvas and tucks away when you go back to it.
  - **Add:** every widget, grouped by what it's for, with a search. Tap to add one, or drag it to where it should go.
  - **Companion:** your Companion pages (see **Companion** below).
  - **Layers:** every widget on the page. **Variables:** Companion's variables and their live values.
- **On the right**, whatever is selected. Tapping a widget opens what it does (**Function**). With nothing selected it shows **the page you're on**: **Name and place** (name, home page, subpage of, move left / right, add a subpage), **Background**, **Page transition**, **Save as preset…**, **Delete page** and **Restyle this page…**
- **Search everything** (toolbar, or **⌘K**): add a widget, go to a page, select a widget by name, open any setting, or run a command.
- **The Companion light** in the toolbar is green when Companion is connected and says so when it isn't. Tap it for the connection settings.
- **Settings** (⚙ in the toolbar, **⌘,**, or right-click the canvas → **Settings…**): everything for the whole dashboard in one window, by topic down the left, with a **Search settings** box at the top (try “pin”, “logo” or “snap”):
  - **Companion:** whether it's connected, its address and port, how often variables refresh, and letting Companion control the screens.
  - **Canvas:** the size (match an iPad or screen, and scale the widgets to fit), the canvas color, the grid size, and the editing aids.
  - **Style:** how the whole dashboard looks (see **Widget style skins**).
  - **Screens:** the address to open on an iPad, the home page and home button, page tabs, what the ☰ menu offers on the screens, and a shortcut to the Screens panel.
  - **Inactivity screen:** dimming screens nobody is using.
  - **Lock screen:** how a locked screen looks (see Screen lock below).
  - **PINs:** set, change or turn off the lock PIN, and the edit PIN.
  - **NDI video:** whether the NDI runtime was found, and where.
  - **Network and backup:** export and import the dashboard, and the dashboard's port.
  - **Updates:** the version you have, **Check for Updates**, and checking automatically once a day (see **Updating**). The daily-check switch saves straight away.
- **Saving in Settings:**
  - Settings kept in the dashboard (Canvas, Styles, Screens, Inactivity screen, Lock screen, the lock PIN) save as you change them and reach every screen straight away.
  - Settings kept on the dashboard computer (the Companion connection, edit PIN, NDI library and port) can only be changed on that computer. They wait for **Save changes** at the bottom of the window (**Undo changes** puts them back), and closing with unsaved changes asks first.
- **Right-click menus:** right-click a widget, the empty canvas or a page tab for quick actions (listed under Widgets below).

## Widgets

| Widget | What it does |
|---|---|
| **Button** | On the **Function tab**: its text, then **When tapped**, then **Safety** (“Are you sure?” and hold to run). **Just do it** runs the same actions every tap; **Ask which one** shows a pop-up question (e.g. “Which camera?”) with a big button for each option (each can have its own color) and Cancel. The tapped option pops, glows and gets a tick while the others fade, so it's clear what was chosen. Each option has its **own list of actions**; Cancel runs nothing. With “Are you sure?” on, tapping an option first asks to confirm it (“Run “Cam 2”?”) over the pop-up; the pick animation and the actions only happen after you confirm, and saying no goes back to the options. Switching to the pop-up moves the button's current actions into Option 1; add, rename, recolor, reorder or remove options, and **Preview** shows it without running anything. Hold to run happens first (the pop-up appears once the hold completes). Optional **Hold to run**: the operator must hold for a set time (with a Ring, Fill, Bar or Border progress animation and countdown) before the actions run; letting go early cancels. **Add an action** opens a menu of everything a tap can do; actions run from top to bottom: **Press**, **Hold** (sends down while touched and up on release, for PTZ moves and similar), rotate left/right, step, set or toggle a custom variable, go to another dashboard page, **lock / unlock screens** (this screen, every other screen, all screens or one named screen), or wait (delay). For example: press a Companion button, then go to the "Cameras" page. It can ask "Are you sure?" before running. |
| **Fader** | Drag to set a value. Choose what it does when moved, then a **Scale**: 0 to 100, Percent, Mixer dB or your own numbers. Its **response** (Scale → Steps and curve) can be **Even**, **Volume** (audio taper) or **Mixer**: 0 dB at ¾ travel, −10 at half, −30 at ¼, like a real mixing desk, with dB scale markings. It can write a **custom variable** (e.g. `custom:mic1_level`), send **rotate left/right** steps to a Companion button, and/or press a button after each change or on release. It can **spring back** like a T-bar or joystick, and can follow a variable so it stays in sync with the real gear. |
| **Dial** | A knob. It works as an absolute value (custom variable) or an **endless encoder** (rotate left/right), and tapping it can press a button. |
| *Fader & dial step buttons* | Optional pair of buttons (top, bottom, left or right; ▲▼, −+, ‹› or ⟲⟳ icons). ▲▼ and −+ stack on top of each other; ⟲⟳ and ‹› sit side by side on the top or bottom. Each press nudges the control's own value (default), or rotates a Companion button one step. Hold to keep stepping. |
| **Switch** | A two-sided switch (ON / OFF, or your own names like SAFE / LIVE), left ↔ right or down ↕ up. **Which side it shows comes from a Companion variable**: pick the variable and the value that means ON (blank = any “true” value), and it follows the real state even when something else changes it. Tapping flips it straight away and runs that side's own list of actions (**When switched ON** / **When switched OFF**, the same action types as a Button); the variable then confirms the new side, or it settles back after 3 seconds if the variable never changes. Without a variable, each screen just remembers its last position. It can ask “Are you sure?” first; sliding your finger off before lifting cancels. Every skin gives it its own look and animation: Simple slides, **Analog** is a chrome bat-handle toggle that snaps over and lights a lamp, **Neon** glides with a light trail and flashes a ring of light, **Studio Light** glides and the knob stretches under your finger, and **Liquid Glass** is a glass pill that springs across with a jelly wobble and turns into a clear lens while pressed. |
| **Text** | Shows any text and live variables, for example a clock with `$(internal:time_hms)`. |
| **Meter** | A bar graph driven by a variable, with warning and peak colors. New meters (and channel strip meters) run from **-99** to 100; change Min and Max in the Function tab. Its **Refresh rate** slider sets how often that variable is read (30 ms–1 s), separately from the global rate in **Settings → Companion**. |
| **Panel** (Tools ▾) | A background box with a title, for grouping controls. |
| **Image** (Tools ▾) | A picture or logo: upload a file or paste a web address. Fit / fill / stretch, size, position, rotation and opacity, an optional caption, and the usual shape, border and shadow. Choosing Image from the Tools menu opens the file picker straight away. |
| **PTZ Joystick** | Drag to pan and tilt a PTZ camera; it springs back to center (and the camera stops) when you let go. Settings: top speed, dead zone, fine-control curve, and invert. Choosing **Pan only** or **Tilt only** turns it into a horizontal or vertical slot. See **PTZ camera control** below. |
| **Auto Tracking** (Camera ▾) | A PTZ camera follows a person on its own. Shows the camera's picture with everyone it sees outlined: tap a person to follow them, or press **Track** for whoever is nearest the middle. **Close / Waist / Full / Thirds** reframe the shot, **Stop** ends it, and a grid button cycles a rule of thirds / histogram overlay. The **Auto Tracking Buttons** version has the same buttons and status line with no picture. See **PTZ auto tracking** below. |
| **Zoom / Focus Rocker** | A spring-back rocker: push toward T to zoom in or W to zoom out (or Near/Far for focus). The further you push, the faster it goes. |
| **Channel Strip** | A console-style channel. On the Function tab you set the channel name, what the fader does, then switch on just the parts you want (ON or Mute button, Solo, Meter); everything under **Fine-tune the fader** already has sensible settings. It has: a name strip with a color, an **ON** button (green while the channel is on; can be switched to a **MUTE** button that lights while muted) and a **Solo** button, a fader (set up exactly like a Fader, defaulting to a dB console scale) and a level meter. Mute/Solo press a Companion button (or toggle a variable) and light up from a **Companion feedback** or a variable. Feedbacks (like a Yamaha DM7 “channel on” state that has no variable) are read from the live look of a Companion button that has the feedback: on when it's lit, when it's a particular color (tap “Use its color now” while it's on), when it isn't its “off” color, or when its text contains a word. A live preview shows the button and whether it counts as on right now. A muted channel's fader dims. On the **Appearance** tab you can style the name box (channel color as a top, bottom or side bar or a full fill; size; shape; outline; text; a background image) and the Mute/Solo buttons (text, size, shape, on/off colors, stacked or side by side, above or below the fader). Step buttons work too. |
| **Status Board** (Tools ▾) | Green, amber or red lights for your gear: **ping** a device or check a port, test a **Companion variable** (e.g. `internal:instance_errors` = 0), show a **Companion connection's** own status (or add **Every Companion connection** for one light each), follow a **Companion feedback** through a button's look, or check that Companion is reachable. The title shows "All good" or how many problems there are. Tiles or a list; tile **width**, **height**, number of **columns**, stretch-to-fill and spacing are adjustable (Function tab → Layout). **Add something to watch** adds a light; tap one in the list to edit it. |
| **Checklist / Notes** (Tools ▾) | A shared pre-service checklist: tap to tick, and every screen sees the same ticks. ↺ unticks everything, or it can untick itself every day or every week (e.g. Sunday 6:00). In **Notes** mode it's a shared notepad anyone can type in during Operate mode. |
| **Webpage** | Shows a web page inside the dashboard: a ProPresenter stage display, Planning Center Live, OBS/vMix web controls, a projector's page. Zoom, auto-reload, a reload button and an optional button that opens the page in its own tab. Some websites don't allow being shown inside another page, and sites behind a “verify you're human” check can keep asking inside a page on an iPad (Safari hides their cookies from embedded pages): use the open button for those. |
| **NDI Video** | A live NDI video monitor: pick a source, choose a quality (Low / Medium / High), fit or fill, and an optional name overlay. It can also have tap actions (e.g. cut this camera to program) and a tally border driven by a Companion button's feedback. See **NDI video** below. |

**The panel on the right** has up to three tabs for a widget (a folded section shows what's set inside, in amber if it still needs something; optional parts have a switch in their heading; **More** holds the settings few people need; tap ⓘ for more about a setting). Tap its name at the top to rename it.
- **Function** (opens first): the label, actions, fader/dial behaviour, camera control. For faders and dials: When moved, Scale, Follow the real level, Touch, Step buttons.
- **Appearance:** Text, Icon (buttons), Name box and Mute & solo buttons (channel strips), **Colors and shape** (shape, fill, border, shadow, opacity), Background image, and **A different style for this one**.
- **Feedback:** match a Companion button's look, or change by itself with a variable.
- **Along the bottom, always in view:** position, size, stacking, lock and hide.

Text, icon and background image each have **move left/right, move up/down, scale/size, rotation and opacity** sliders; double-click a slider to reset it.

**Every slider can also be typed into:** the box beside each slider in the panel on the right shows its exact value, with its unit (px, %, °, s, ms). Click it, type a number and press Enter (or click away); Esc cancels. A typed value is used exactly (it isn't rounded to the slider's steps) but is kept within the slider's range. Sliders that say *Auto* when empty (like heights) go back to Auto if you clear the box. Dragging the slider or double-clicking to reset updates the box too.

Text also has italic, ALL CAPS, letter spacing, line height, outline, drop shadow and a background color. The icon can sit above, below, left of, right of, or behind the label.

Shapes: square, rounded (adjustable radius), pill, circle, hexagon, octagon, diamond and chevron. Each widget also has colors, a gradient, a border, a shadow, fonts, text alignment, a background image or logo, and opacity.

**Background fill** (Appearance → Colors and shape) is one choice at a time:
- **Solid** — one color.
- **Gradient** — a top color fading to a bottom color.
- **Fade** — the background slowly cross-fades between 2 or 3 colors (＋ 3rd color adds the third), over and over. **Fade speed** sets how long one full round takes (1–60 s; double-click to reset to 6 s). It runs on the graphics chip, stays smooth on iPads, and every widget's fade keeps its rhythm through live updates. A Companion color or a rule that sets the background takes over while it applies; choosing a skin switches Fade and Liquid off.
- **Liquid** — inspired by "liquid glass" motion backgrounds: rounded ridges of glass that swell and thin as they flow, each with a crisp highlight on the side facing the light, a tinted rim and a soft shadow. The glass bends light like a lens: through each ridge you see the color from beside it, light that passes through glows along its far edge and is focused into a bright line in its shadow, and its edges and glints split into thin fringes of color, the way real glass splits light. The ridges are drawn live from a slowly changing landscape so the lines really flow, merge and split into each other (small loops shrink away smoothly instead of leaving specks). Underneath, pools of 2 or 3 colors swirl and blend (color 1 is the base), drifting the other way from the glass for a sense of depth, and a broad sheen of light passes slowly over it all. Big widgets and page backgrounds get larger, calmer shapes; small buttons get a finer pattern. **Flow speed** sets how fast it moves (1–60 s; double-click to reset to 12 s). It's drawn by the graphics chip (WebGL): one shared renderer for all Liquid widgets, about 30 frames a second, skipping widgets that are off screen and pausing when the screen is hidden. On a device without WebGL it falls back to a simpler version with drifting colors and gliding ridges.
- **None** — no background; whatever is behind shows through.

**Icons:** click **Choose…** next to Icon. There are two tabs: **Material icons** (all ~2,200 Google Material icons, with booth favorites first and search) and **Emoji** (Apple emoji grouped by category, with search). The Material icon font is bundled with the app, so icons also show on iPads with no internet. Icons can have their own color.

## Widget style skins

Choose how your dashboard looks once, in **Settings → Style**. One tap sets the style for every widget you add and for Operate mode's menus, pop-ups and lock screen. If widgets already on your pages have another style, **Restyle** there brings them all in line (one undo step).

To make something look different on purpose: a widget's **Appearance** tab ends with **A different style for this one**, and **Restyle this page…** (click an empty spot on the canvas, or right-click it) does a whole page. The styles:

- **Liquid Glass** — modelled on Apple's Liquid Glass. The glass has no color of its own: it blurs, brightens and enriches whatever is behind it (the page background, a picture, other widgets), so the page shows through and tints it. A hairline of light wraps its rim, brightest at the top-left and bottom-right corners (in the widget's border color, so a colored border gives a colored rim); its edge bends light inward with a faint cool/warm split; it floats on a soft shadow. Touching a button makes the glass flex (it grows a little and springs back) and light up from your fingertip. Fader knobs are white capsules that turn into a clear glass lens while you drag them, and switch knobs do the same while pressed; knobs are glass beads.
  - **Glass: Regular / Clear** (shown when Liquid Glass is chosen): **Regular** (the default) is frosted, so text stays easy to read over anything. **Clear** is barely frosted, for widgets over a picture, video or a lively background; keep its text bold and bright. Big panels get thicker glass, as Apple does for large surfaces.
  - It starts with **no background fill**; choose Solid or Gradient in Colors and shape to tint the glass, the way Apple tints a prominent button (keep the color see-through). Text widgets stay plain text, not glass.
  - It follows the iPad's accessibility settings: **Increase Contrast** gives the glass a dark backing and a crisp white edge, and **Reduce Motion** turns off the flex and the wobble. (**Reduce Transparency** makes it nearly solid on browsers that report that setting; Safari currently doesn't.)
  - Like Apple's, it's meant for controls on top of a background: it looks best over a colorful or moving page background, and works best when glass widgets don't sit on top of each other.
- **Simple** — the standard clean, dark look.
- **Analog** — a vintage mixing console: brushed-metal panels, cream keycaps, black ridged fader caps with a white line, knurled knobs with a printed scale, LED-segment meters, amber clocks and channel names on console tape.
- **Neon** — dark glass with glowing cyan and magenta outlines, glowing faders and LED meters.
- **Studio Light** — bright and flat: white keys on soft grey.

A preset sets the widget's colors, shape, border and typeface (its text, icon and picture stay), plus the extra details colors can't (fader caps, knob scales, LED segments, glows). Everything can still be fine-tuned in **Colors and shape** above it. Choosing **Simple** puts a widget back to the standard look exactly.

**Many at once:** drag a box around widgets on an empty part of the canvas (or press ⌘A for all of them), and the panel on the right lines them up, colors them, or gives them **A different style for these**.

**New dashboards start in Liquid Glass**, for new widgets and for Operate mode's menus and pop-ups. Dashboards made before 1.5.0 keep Simple. Change it in **Settings → Style**.

**Widgets and menus in different styles:** in **Settings → Style**, open **Set widgets and menus separately**. **New widgets** is what everything you add starts in, on any page; duplicated and pasted widgets keep the look they were copied with. It's one choice for the whole dashboard, saved with it (and in exports).

**Menus & pop-ups style:** Operate mode's own controls can wear a skin too: the ☰ and home buttons, the ☰ menu, the page tabs, the “Are you sure?” and option pop-ups, the lock screen and its number pad, the lock PIN pop-up, messages from Companion or Automation, notices and the “not connected” banner. It follows your dashboard's style; to choose another, open **Settings → Style → Set widgets and menus separately** and pick one under **Menus and pop-ups**; for Liquid Glass, also pick Regular or Clear. **Simple** is the standard look.

- **Liquid Glass**: frosted glass that the page shows through, capsule buttons that flex when touched, and a lock screen like an iPad's. **Clear** glass is barely frosted, with a darker dimming layer behind pop-ups so their text stays readable. It follows the iPad's Increase Contrast and Reduce Motion settings, and turns solid where the browser reports Reduce Transparency.
- **Analog**: screwed-on brushed-metal panels, cream keycaps with capital-letter legends, amber lamps for what's selected, an amber clock and LED dots on the lock screen.
- **Neon**: dark panels with glowing cyan edges and magenta keys; the lock screen has a glowing clock over a faint grid.
- **Studio Light**: white cards and keys on soft grey, blue for what's selected, and a bright frosted lock screen.

It's one setting for the whole dashboard, saved with it, and every screen in Operate mode picks up a change straight away, with no reload. Your widgets keep their own style. In Edit mode, the ☰ and home buttons previewed at the canvas's top-right corner show the style, and **Preview** opens a sample **Safety pop-up**, **Options** pop-up or **Lock screen** in it. The lock screen preview locks nothing: type any PIN, press Esc or tap **Close preview** to close it.

## Faders, dials & channel strips → Companion variables

New faders and dials get their own custom variable automatically (`Dashboard_Fader_1`, `Dashboard_Fader_2`, … / `Dashboard_Dial_1`, …). The Function tab includes a step-by-step **Set up Companion** guide:

1. In Companion, go to **Variables → Custom Variables** and create the variable.
2. Go to **Triggers → Add Trigger**.
3. Under **Events**, add **On variable change** and set **Variable to watch** to `custom:Dashboard_Fader_1`.
4. Leave **Condition** empty.
5. Under **Actions**, add your device's level action, with `$(custom:Dashboard_Fader_1)` in its value field (switch the field to expression mode if it has that toggle).
6. **Enable the trigger.** New triggers start disabled.

**Reordering actions:** drag an action by the grip down its left side (⋮⋮), or use its ↑ ↓ buttons — the others slide out of the way, and the panel scrolls if you drag near its top or bottom. Works with a mouse or a finger. Undo (⌘Z) puts the order back.

**Choosing a Companion button** (in any action, strip button, switch side and so on): under the page / row / column boxes you see a **live picture of that exact Companion button** — its real look, feedbacks included, with a green *Live* dot — so you can see at a glance what will be pressed. Hover it for the button's text. If Companion can't send a picture, it shows a tile in the button's own color and text.

## Following a Companion button's look

Every button, fader and dial has a **Match a Companion button** section (on its Feedback tab):

- **Look exactly like it** (buttons): the dashboard button shows exactly what Companion draws for that button, live, including all its feedbacks (tally, on/off, status colors, PNG icons…). You can still choose your own shape, and optionally draw your own label on top.
- **Just take its colors**: keeps your own design but takes the Companion button's current **background color** (applied to your background, border, or fader/dial fill), its **text color**, and optionally its **text**. “Keep my colors while it's black” means your design shows until a feedback turns the button a color.
- By default it follows the Companion button from the first action; untick that to follow any other button.
- **Choose…** and the **Companion** panel on the left show real picture previews of your Companion buttons. New buttons added from the panel mirror the Companion look automatically (untick the box at the bottom to turn that off).

This uses Companion's **Satellite API** (port 16622) "button subscriptions". Turn on **Satellite subscriptions** in Companion's settings (Settings → Satellite) if they aren't already allowed; without them, buttons still work but can't show Companion's live picture.

Editing shortcuts:
- Drag to move; use the handles to resize (hold ⇧ to keep the proportions).
- Drag on empty canvas to select several widgets.
- ⌘D duplicates, ⌘C/⌘V copy and paste (also between pages), ⌘Z / ⇧⌘Z undo and redo.
- Arrow keys nudge (⇧ moves by a whole grid step). Hold ⌥ while dragging to ignore the grid.
- **Guides** (**View → Snap to guides** in the toolbar): while you move or resize a widget, its edges and centre snap to the canvas's edges, middle, thirds and quarters, and line up with the edges and centres of the other widgets on the page. Colored lines show what it snapped to: blue for the edges and middle, purple for thirds and quarters, pink for another widget. Guides win over the grid when they're close; hold ⌥ to move freely.
- ⌘] / ⌘[ bring a widget forward or back one step; add ⇧ to send it all the way to the front or back.
- **Layers** (on the left): lists every widget on the page, front-most at the top. Drag ⋮⋮ to restack, double-click a name to rename it, 👁 hides a widget in Operate mode, and 🔒 locks it so canvas clicks go straight through (handy for background panels). A locked widget can still be selected from the list and edited.

- **Reorder pages:** drag a page tab left or right along the bottom bar in Edit mode. On an iPad, hold the tab for a moment first, then drag. ⌘Z undoes it.
- **Subpages:** group pages under a parent page, e.g. an “Audio” tab holding Band, Vocals and Playback.
  - Make one with **＋ Page → Put it… as a subpage of**, the **＋ Subpage** button on the sub-tab row, right-click a tab → **Add a subpage… / Make it a subpage of**, or **Subpage of** in the page's settings.
  - A parent tab shows how many subpages it has. Opening it shows a second row of sub-tabs (⌂ is the parent page itself); in Operate mode tapping the parent returns to whichever subpage you were last on.
  - With page tabs on the left or right, subpages appear indented under their parent. In the ☰ menu they're tucked under their parent: tap the small number on its card and they slide down in a tray below that row. The group you're in opens automatically, and its card shows which subpage you're on.
  - Drag sub-tabs to reorder them; dragging a parent tab moves its subpages with it. **Move out of …** makes a subpage a normal page again. Deleting a parent keeps its subpages as normal pages.
  - One level deep: a page that has subpages can't itself be a subpage.

Right-click menus (on a computer, in Edit mode; Control-click works too):
- **A widget, or a row in Layers:**
  - Edit properties, Edit actions, Rename layer
  - Cut / Copy / Paste / Duplicate
  - **Copy style** / **Paste style**: copy one widget's look onto others of the same type
  - **Arrange** (front/back), **Align** and **Space evenly** (when several are selected), **Center on page**
  - **Move to page** / **Copy to page**
  - Lock, Hide in Operate mode, Delete
  - With several widgets selected, the menu acts on all of them.
- **Empty canvas:**
  - **Paste here** (at the pointer) and **Add widget here**
  - Select all, Undo / Redo
  - **Unlock** for any locked widget under the pointer
  - Snap to grid, Show the iPad status bar, Snap to guides
  - Page settings, Canvas size & grid… (Settings → Canvas), **Settings…**, Save page as preset
- **A page tab:**
  - Open, Rename, Page settings
  - **Duplicate page**, **Save as preset**, Paste widgets onto this page
  - Move left / right, Add a page, Delete page

## Companion variables

The **Variables** tab lists **every** variable Companion has (often thousands), grouped by connection with descriptions. Tap a connection to see live values, or search by name or description (all words must match, e.g. “program input”). Tap ☆ to keep a variable under **My variables**; those show first in every `$( )` picker, and the pickers can also search the full list. (The full list is read from the same live connection Companion's own web page uses; if a future Companion changes that, you can still add variables by name.)

- **Variables** (on the left): add any variable as `connection:variable`. For example, `$(atem:pgm1_input)` in Companion becomes `atem:pgm1_input`, and custom variables are `custom:name`. Each one shows its live value and appears in every `$( )` picker.
- **Labels** can contain live values: `CAM $(atem:pgm1_input)`.
- **Change with a variable** (on every widget, Feedback tab): *when variable X is / is not / is on / is above / contains …* **Add a change** to change the background, text color, border, fill color, label or icon, or make the widget blink, hide, stop taking taps, or **use another Companion button**. Each rule says **On now** or **Off now** while you edit it.
- **Companion** (on the left, in Edit mode): opens a panel showing your Companion pages exactly as Companion lays them out (grid size comes from Companion).
  - **Search pages by name**: type “ptz” or “projectors”, or a page number. ◀ ▶ jump to the previous/next page that has buttons.
  - **Tap** a button to add it, or **drag** it onto the canvas to drop it exactly where you want. The panel stays open while you add several; click anywhere outside it (or press Esc) to close it.
  - With one dashboard button selected, you can choose to point that button at the Companion button instead.
  - **Add whole page** lays out every button on that Companion page (skipping the page up/down/number buttons).
  - The **Browse Companion…** picker under Function has the same page search. **Mirror the Companion button's live text** makes a dashboard button show whatever text that Companion button shows.

> If the full list can't be read (for example after a Companion update changes how its web page gets it), add the variables you need by name instead. You can find the names in Companion under **Variables**.

## NDI video

Browsers can't receive NDI directly. The dashboard computer receives the NDI stream with a small helper (`bin/ndi-bridge`) and sends the picture to every screen as compressed frames over the network.

- **One-time setup:** install the free **NDI SDK for Apple** (or **NDI Tools**) from ndi.video on the dashboard computer. Booth Dashboard finds the NDI runtime automatically; **Settings → NDI video** shows which file it found and lets you point at a different `libndi.dylib`.
- **Sources** show up in the NDI widget's Source list. A built-in **🧪 Test Pattern** works even without NDI installed.
- **Quality presets:**
  - **Low:** 640 px, 10 fps, using NDI's low-bandwidth stream.
  - **Medium:** 960 px, 20 fps.
  - **High:** 1280 px, 30 fps.
  - You can override the frame rate or width per widget.
- **Picture overlays:** in Operate mode, tap a video to cycle its overlay: **off → rule of thirds → histogram → thirds + histogram → off**. The name of the overlay shows briefly. The histogram shows brightness (white) and red, green and blue levels. Each video remembers its own choice on that screen. A video that has tap actions keeps running them when tapped and doesn't cycle overlays.
- **Sharing:** each source is received only once, however many screens show it, and it stops a few seconds after nobody is watching.
- **Latency:** expect it to be slightly behind the program feed. This is for confidence monitoring, not frame-accurate preview.
- **Rebuilding:** `ndi/build.sh` recompiles the helper if it's ever needed.

NDI® is a registered trademark of Vizrt NDI AB.

## PTZ camera control

Add camera controls from **Add → Camera (PTZ)** on the left, or right-click the canvas and choose **Add widget here → Camera controls**:
- **Pan / tilt joystick**
- **Pan-only slider** and **Tilt-only slider**: the joystick already set to one axis
- **Zoom rocker**
- **Focus rocker**: the rocker already set to focus

The joystick and rocker can control a camera three ways:

1. **NDI camera directly (recommended for NDI PTZ cameras):** pick the camera from the list. Pan, tilt, zoom and focus speed go straight to the camera over NDI, with smooth variable speed and no Companion setup. The panel on the right shows "✓ Camera accepts PTZ control over NDI" when it's ready.
2. **Companion custom variables:** the joystick writes speed values (e.g. `custom:ptz_pan` / `custom:ptz_tilt`, ±24 at full deflection, 0 when released) for your Companion PTZ actions to use.
3. **Hold Companion buttons:** pick a Companion button for each direction (diagonals optional). Each one is held down while the joystick points that way, like holding it on a Stream Deck.

Buttons also have **PTZ camera** actions:
- **recall preset** (with speed)
- **move while held** (any direction, zoom or focus, at a set speed)
- **save preset**
- **auto focus**

You can combine them with other actions, e.g. recall a preset and press a Companion button.

**Safety:** the camera stops the moment a finger lifts. The dashboard computer also stops the camera within about a second if an iPad loses Wi-Fi or closes mid-move.

## PTZ auto tracking

A camera can follow one person around the stage by itself. Add it from **Camera ▾ → Auto tracking**:
- **Auto tracking (video + controls):** the camera's picture with everyone it can see outlined, plus **Track / Stop** and **Close / Waist / Full / Thirds**. Tap a person on the picture to follow them; the one being followed has a green outline. The grid button cycles the picture overlay like tapping an NDI video does: rule of thirds, histogram, both, off (remembered on that device).
- **Auto tracking buttons:** the same buttons and status line without the picture. Track follows whoever is nearest the middle of the shot.

Both can control the same camera at once (for example the picture on one iPad and the buttons on another).

**Setting it up** (Function → Auto tracking):
1. **Camera control:** **Canon (HTTP)** for Canon PTZs such as the CR-N series (no login needed), or **VISCA over IP** (UDP 52381: Sony, BirdDog, Panasonic, newer PTZOptics) or **VISCA over TCP** (5678: PTZOptics and most budget cameras).
2. **Camera address** (and port, if it isn't the usual one).
3. **Picture to track from:** **Automatic** (the default) uses the camera's NDI picture, found by its IP address, so there's nothing to pick; it's usually quicker than a Canon's own preview, which is the fallback when there's no NDI. You can also pick an NDI source by hand. VISCA cameras need their NDI picture.
4. Optional: which **framing buttons** to show (any of Close, Waist, Full and Thirds, e.g. just Full and Thirds), the **shot to start with** (keep the current framing, Close, Waist or Full), **follow speed** (0.5 to 2), whether it **tilts**, and whether it **zooms** gently to keep the person the same size.

**Shot sizes:** **Close** (shoulders up), **Waist** (waist up), **Full** (full length) and **Thirds** (the Full size framed lower: head on the upper rule-of-thirds line, bottom of the frame around the ankles).

**How it frames people:** like a broadcast camera operator. It works out whether the shot is shoulders up, waist up or full length, keeps the eyes near the upper third line, leaves room ahead of someone walking, lets them move a little before the camera follows, and eases into and out of every move. The first framing after **Track** (or a size button) is quick; after that, zooms are slow and smooth. It keeps to the same person by where they were, their size and what they look like (clothes, build, coloring). It won't swap to someone it already saw standing nearby, so it stays with them when people cross, and waits for them if they're hidden for a moment. The outlines on the picture are smoothed so they don't jump. Canon cameras report their real angle and zoom, so tracking moves in real angles and keeps up even zoomed in.

**What stops it:** **Stop**, or touching the same camera's NDI joystick, zoom rocker or presets: the joystick takes over at once, and tracking lets go of the camera's control so the joystick's moves go through. (The camera is recognised by its NDI name or its IP address, so this works whichever picture tracking uses. Controls that go through Companion can't be seen, so press Stop first.) If the picture stops coming in, the camera stops too, and quitting Booth Dashboard stops any camera it is moving.

**Good to know:**
- People are found on the dashboard computer with Apple's Vision framework, by a small helper built with the app (`vision/person-detect.swift`). It isn't face recognition and stores nothing.
- The picture runs slightly behind real time (NDI|HX, decoding and finding people add up). Tracking measures that delay while it follows someone and allows for it; the widget's Function tab shows the measured delay. A camera can't know someone has stopped until the picture shows it, so a little overshoot after a quick stop is normal. It suits someone walking the stage, not running.
- A Canon lets one controller move it at a time. If Companion or the camera's web page has control, the widget says **Waiting for control of the camera** until it's free.
- The tracking is adapted from [Churchfront Video](https://github.com/Churchfront/churchfront-video) (Apache License 2.0); see `NOTICE.md`.

## Page transitions

Each page can have its own transition, played when a screen in Operate mode switches **to** that page (tabs, subpages, the ☰ menu, “Go to page” buttons and Automation). Set it in the page's settings (click an empty spot on the canvas) under **Page transition**:

- **Style:** None, Fade (the default), Slide (the new page glides over while the old one eases back and dims), Push (both move together), Zoom, Blur or Flip (a 3D card turn).
- **Speed:** 0.15–1.2 s. **Direction** (Slide, Push, Flip): Auto follows the page order — forward pages come in from the right, earlier pages from the left — or pick left / right / up / down. **Feel:** Smooth, Snappy, Gentle or Springy.
- **Preview** plays it in the editor; tapping a style or direction previews it too. **Use on all pages** copies it everywhere.
- Fade, Slide, Push, Zoom and Flip animate only position, scale and opacity, which the graphics chip handles without redrawing the page, so they stay smooth on iPads. Blur uses a blur filter, so it's the heaviest style. Screens set to “reduce motion” skip transitions.

## Screens

![The Screens panel](docs/screenshots/screens-panel.png)

The **Screens** button in the Edit toolbar (its green number is how many other screens are in Operate mode) opens a live list of every device that has the dashboard open right now. Each card shows:
- **Identify**, which makes that screen show its name in big letters for a few seconds (and **Identify all** at the top does every screen at once) — handy for telling the iPads apart.
- **Lock / Unlock** for that screen (and **Lock all** / **Unlock all** at the top). A locked screen gets a purple **Locked** tag, and its preview shows the lock screen. See **Screen lock** below.
- the device (iPad, iPhone, Mac, Windows PC… worked out from its browser) and its address, and whether it's in **Operate** or **Edit** mode. ✎ gives a screen a name, like "Front of House iPad"; names are kept on this computer (`data/screens.json`) and stay with that device.
- a **live preview** of the page it's on, shaped like that device's screen and drawn from the same widgets and live values (video and webpages show as labelled boxes rather than being streamed again).
- which page it's on, how long it's been connected, and **Edit page** to open that page in the editor.
- **Details**: everything about that screen, starting with the **best canvas size for it** — the exact room the dashboard gets there in Operate mode, after page tabs (measured on the device; estimated until it has been in Operate mode at its current window size). **Use this size for the canvas…** opens **Settings → Canvas** filled in with it, with **Scale the widgets on every page** ticked to keep layouts in proportion (press **Use this size**); if your canvas already matches, it says so. Also listed: the screen size in points and pixels (and Retina factor), orientation, the browser window size, how your current canvas fits (exactly, or how big the empty bars are), the system and browser versions, whether it's running as a Home Screen app or a browser tab, touch, network address, mode, page and when it connected. It updates live while open.
A screen that's asleep or has the app in the background is marked as such; screens that close the dashboard drop off the list straight away. The same browser open in two tabs shows as two cards.

## Locking down the ☰ menu

**Settings → Screens → ☰ menu on the screens** chooses what people using a screen in Operate mode can find in its ☰ menu, e.g. for an iPad mounted on the wall. Tick what to offer:

- **Pages** (switch to any page), **Page tab position**, **Home button switch and home page**, **Dim switch**, **Full screen**, **Reload**, **Dim now**, **Lock this screen**, **Set / change lock PIN**, **Edit dashboard** and **Addresses** (Companion's address after “Companion connected” at the top, and the “Open on any device: http://…” line at the bottom).
- **Out of the box** the menu offers Pages, Full screen, Reload, Dim now, Lock this screen and Set / change lock PIN. Page tab position, the home button switch, the dim switch, Edit dashboard and the addresses are left out. **Back to the standard choices** puts that back.
- **Anything left out follows the dashboard's own settings**, even if a screen had changed it before: page tabs as set under **Page tabs** (on or off), the home button and home page as set under **Home page** (the home button shows on every screen unless you untick it), and dimming as set in **Inactivity screen**.
- A section with nothing left in it disappears. Screens already open pick up changes straight away.
- With **Edit dashboard** left out, edit from the dashboard computer, or open the dashboard's address with `?mode=edit` on the end (the edit PIN still applies, so set one in **Settings → PINs** if the iPads shouldn't be able to).

## Screen lock

![The lock screen](docs/screenshots/lock-screen.png)

Lock a screen so nobody can use the dashboard on it until they type the **lock PIN** — e.g. iPads left in the room between services.

- **The lock PIN** (4–8 digits): set it in **Settings → PINs** (on any device), or on any screen from the ☰ menu → **Screen lock → Set lock PIN** (a number pad; changing it from another device asks for the current PIN first). **Turn off screen lock** there removes the PIN and unlocks every screen. Screens can't be locked until a PIN is set.
- **Locking:** ☰ menu → **Lock this screen**; the **Screens** panel (one screen, **Lock all**, **Unlock all**); a button with the **Lock / unlock screens** action (*This screen*, *Every other screen*, *All screens* or one named screen; lock, unlock or toggle); an **Automation** event; or Companion.
- **The lock screen** fades in over a blurred dashboard: a big clock and date, a padlock that drops shut, and a phone-style number pad. Each digit fills a dot; the PIN unlocks as soon as the last digit is in (or type it on a keyboard). A wrong PIN shakes the dots and the padlock; after 5 wrong tries it waits 30 seconds (longer each time). The right PIN springs the padlock open in green and the lock screen lifts away. It wears the dashboard's **Menus & pop-ups style** (see Widget style skins).
- **How it looks:** **Settings → Lock screen**. The preview on the left is the real lock screen, shrunk, over the page you're on; **Preview full screen** shows it on this screen (type any PIN to see it open). Changes save as you make them, and screens that are locked right now change straight away.
  - **Background:** *Blurred page* (the standard, in your Menus & pop-ups style), *Dimmed page* or *Picture* (any photo, shrunk to 1600 px; both with a **How dark** slider), or *Black*.
  - **Show:** a clock (12- or 24-hour; small, medium or large), the date, the padlock, when it was locked (“Locked at 9:41 PM”), and a logo (any picture, with a size slider).
  - **Words:** your own **Title** (instead of “Screen locked”) and **Message** (instead of “Enter the PIN to use the dashboard”), e.g. “Ask the tech director for the code”. Leave them blank for the standard words.
  - **Keypad:** on the right, on the left or underneath (on a screen held upright it's always underneath), and whether letters show under the numbers.
  - **Back to the standard look** puts everything back. If what you've chosen is too big for a screen (a large clock and logo with the keypad underneath, say), it shrinks to fit.
- It's kept on the dashboard computer (`data/locks.json`), so reloading the page or restarting doesn't unlock anything — a locked screen is covered again straight away. **All screens** includes screens that connect later. Typing the PIN on one screen unlocks just that screen.
- The lock covers Operate mode. While locked, the ☰ menu and keyboard shortcuts are out of reach; messages and **Identify** still show on top.

## Inactivity screen

![The inactivity screen](docs/screenshots/inactivity-screen.png)

When nobody has touched a screen for a while, it dims and shows a calm screen with a clock and **Tap anywhere to wake**. It's off until you turn it on.

- **Turning it on:** **Settings → Inactivity screen**. Switch on **Dim screens nobody is using** and pick how long to wait (15 seconds to 2 hours). Changes save as you make them; the settings are part of the dashboard, so every screen follows them, and screens already open pick up changes straight away.
- **How it looks:**
  - **Background:** *Dimmed page* (with a **How dark** slider), *Blurred page* or *Black*.
  - **Animation:** how the clock, logo and title move. Each choice's tile plays its movement, sped up. All but *Still* and *Breathe* keep things from sitting in one spot for hours, and the iPad's Reduce Motion setting stops them all.
    - *Still* stays in the middle.
    - *Drift* (the standard one) wanders slowly around the middle.
    - *Float* bobs and sways gently, as if on water.
    - *Breathe* slowly swells and glows, then settles.
    - *Orbit* circles slowly around the middle.
    - *Bounce* glides from edge to edge and bounces off the sides.
    - *Hop* fades out and back in somewhere new every 20 seconds.
  - **Show:** a clock (12- or 24-hour; small, medium or large), the date, a logo (any picture, with a size slider), a title (e.g. *Main Auditorium · Booth*), a Companion connection light, and your own wake-up message. Untick **Box around the wake-up message** to show just the words.
  - The preview on the left updates as you change things. **Preview full screen** shows it on this screen (tap to close).
  - It wears the dashboard's **Menus & pop-ups style** (see Widget style skins).
- **Waking up:** a tap anywhere, a key, or moving a computer's mouse. The waking tap never presses anything underneath, even a button right under your finger. Messages from Companion or Automation wake it too (you can turn that off; the message still shows on top). **Identify** always wakes it.
- **With a locked screen:** a locked screen still dims after the same wait, and shows **Locked** next to the wake-up message. Waking it shows the lock screen, which still asks for the PIN; the waking tap or key never counts as a PIN digit.
  - The two screens **morph into each other** instead of one fading over the other. What both have (clock, date, logo, title) glides to where it sits on the other screen, resizing and cross-fading on the way. The wake-up message turns into the lock screen's message, the little **Locked** padlock grows into the big one (and "Locked" into the title when the inactivity screen has none), and the keypad pops in from its middle key outwards. Dimming plays it backwards, more slowly: the keypad pops away, corners first.
  - Waking it halfway through dimming just puts the lock screen back. With the iPad's Reduce Motion setting on, it fades instead.
- **Each screen:** ☰ menu → **This screen** has a switch to turn dimming off on just that screen (e.g. the computer running the dashboard), and **Dim now** dims it straight away. (The switch is only there if **Settings → Screens → ☰ menu on the screens** offers **Dim switch**; otherwise every screen follows the setting here.)
- It only happens in Operate mode, and only while the dashboard is on screen. Edit mode never dims.

## Automation

**Automation** (toolbar, next to Settings) runs events on a schedule, and **one event can do several things at once** — e.g. at 10 PM: switch every screen to “Main”, show “Room closed for the night”, and lock them.

- **Collapsed** (how events start): one tidy line each — the arrow, an on/off switch, icons for what it does, the name, **Run now** and delete; underneath, its status (“Next: today at 11:59 PM”), schedule (“Every day · 11:59 PM”) and a colored chip per action (“Main”, “Service starts…”, “Lock all”). Click the arrow or the card's header to open it; **Expand all / Collapse all** at the top does every event. Which ones are open is remembered on this computer.
- **Open**, it has two parts: **When** (days and time, or date and time) and **What happens** — a numbered list of **actions**. Each action is **Switch page**, **Show a message** or **Lock screens** (lock or unlock), with **On** to choose all screens or one named screen, and ✕ to remove it. **Also: + Switch page / + Show a message / + Lock screens** adds another. All of an event's actions run at its time, top to bottom.
- The card's colored edge shows what it does (blue page, amber message, purple lock — blended when it does several), and a dashed chip or the status line points out anything not filled in yet (e.g. “Action 2: choose a page”).

- **Recurring:** pick the days of the week (or Every day / Weekdays / Weekends) and a time, e.g. every Sunday at 8:45 AM → “Worship”.
- **One-time:** pick a date in the next 12 months and a time, e.g. Christmas Eve at 5:30 PM → “Candlelight”.
- **Run now** does every action in the event straight away, to test it.
- **Messages:** the text (e.g. “Service starts in 5 minutes”), a style — **Info** (blue), **Warning** (amber) or **Alert** (red, pulsing) — how long it stays up (seconds, or tick **Until dismissed** to leave it up until someone taps or swipes it away), and which screens show it (all, or one named screen). **Preview** shows it on your own screen without sending it.
- **Locking** locks or unlocks the screens at that time (e.g. lock every iPad at 10 PM, unlock them at 8 AM on Sunday). It shows whether a lock PIN is set, with a link to set or change it.
- **Messages on screen** appear as a big banner across the top. Operators can **tap it** or **swipe it up** to dismiss it early (it follows the finger; a short drag springs back). Companion's *Show a message* action uses the same banner.
- Screens in Operate mode jump to the page and show a short notice; anyone in Edit mode just gets the notice, so they aren't moved mid-edit.
- It runs on this computer (the dashboard server), so it works with no editor open — the dashboard just needs to be running. If the computer was asleep at the time, it still fires if it wakes within 2 minutes.

## Controlling Booth Dashboard from Companion

Booth Dashboard comes with its own **Companion module** (in the `companion-module` folder), so Companion buttons, triggers and schedules can control the screens — the other direction from everything above.

**Installing it (once):**
1. In Companion, open **Modules** → **Import module package**, and choose the module package: the `booth-dashboard-companion-module-<version>.tgz` from the Releases page, the one **Download module** in **Settings → Companion** or **Save Companion Module…** in the menu bar menu saves, or the newest `companion-module/booth-dashboard-<version>.tgz` if you built it yourself (build it first with `npm install` then `npm run package` in `companion-module`; currently 1.3.0). After importing a newer version, check the connection is using it (Companion lets you choose the module version per connection); your connection settings and buttons stay.
2. Open **Connections**, add **Booth Dashboard**, and set the address to **127.0.0.1** (if Booth Dashboard runs on the same computer as Companion) and port **8080**.
3. In Booth Dashboard → **Settings → Companion**, keep **Let Companion control the screens** ticked (it's on by default; untick it and press **Save changes** to lock Companion out).

The connection goes green when it's talking to Booth Dashboard. Its lists of pages, screens, automation events, checklists, auto tracking cameras and Status Board devices fill in and stay up to date by themselves.

**Actions:** Go to page (all screens or one screen; pick the page or type its name), Next / Previous page, Show a message on screens (Info, Warning or pulsing Alert banner, for a set time or until dismissed), Dismiss messages, Lock / unlock screens (all or one; lock, unlock or toggle), Identify screens (each shows its name in big letters), Switch Operate / Edit mode, Reload screens, Run an Automation event, Reset a checklist, Tick / untick a checklist item, and **Auto tracking**: start / stop / toggle a camera (with a framing, or the widget's), change its framing (Close, Waist, Full, Thirds), stop every camera. Tracking cameras are the ones with an Auto tracking widget on the dashboard; Companion can run them even when no screen shows the widget. Screens in Operate mode switch pages; anyone editing just gets a notice.

**Feedbacks:** Screen is on a page (any screen, every screen, or one), Screen is connected, Screen is in Operate / Edit mode, Screen is locked, Auto tracking camera is tracking (at all, following, or lost them), Camera is using a framing, Checklist is complete, Status Board device is down / up.

**Variables:** `screens_connected`, `screens_operate`, `screens_list`, `screens_locked`, `cameras_tracking`, `devices_down`; for each screen (named after it, e.g. `front_of_house_ipad`): `page_…`, `mode_…`, `connected_…`, `locked_…`; for each tracking camera: `track_…_tracking`, `track_…_status`, `track_…_framing`; for each checklist: `checklist_…_done`, `_total`, `_progress`; for each Status Board network check: `device_…` (OK 12 ms / Down).

**Presets:** a button per page (switches every screen, lights while any screen shows it), a button per screen (shows its page, green while connected, press to identify), previous / next / identify / reload / message buttons, **Screen lock** buttons (Lock all, Unlock all, a toggle, and one per screen — purple while locked), **Auto tracking** buttons per camera (Track / Stop: green while following, amber when it has lost them; Close / Waist / Full / Thirds, lit while in use; Stop all), a button per **checklist** (shows progress, green when complete, press to reset) and per **Status Board device** (green while answering, red when not).

Screens are named in Booth Dashboard's **Screens** panel. If an edit PIN is set and Companion runs on a different computer, enter the PIN in the connection's settings.

**Rebuilding the module** after changing its code: in the `companion-module` folder run `npm install` once, then `npm run package`; import the new `.tgz` in Companion the same way. Booth Dashboard's side of it is `/api/remote/state`, `/api/remote/events` and `/api/remote/command`.

## Settings and files

- Everything for the whole dashboard is in **Settings** (see **Where things are**): the Companion address (blank = auto-detect on this computer), the Companion port (8000) and how often variables refresh (**Companion**); the dashboard port, 8080 (**Network and backup**); the Edit PIN and lock PIN (**PINs**); how a locked screen looks (**Lock screen**); the version and **Check for Updates** (**Updates**); and more.
- In Companion, **Settings → Protocols → HTTP API** must be enabled.
- **The data folder** is `~/Library/Application Support/Booth Dashboard` for the downloaded app, or the `data` folder inside the project for the source version (the paths below are inside it; **Show Data Folder** in the menu bar menu opens it).
- Your dashboard is saved automatically to `data/dashboard.json`. Rolling backups go in `data/backups/`. Live checklist and notes state is kept in `data/shared.json`, so it survives a restart. You can also **Export / Import** the dashboard from **Settings → Network and backup** (importing asks before it replaces anything).
- **Your local data stays on this computer.** Everything Booth Dashboard saves goes in the `data` folder: your dashboard and its backups, the screen names, the log, and the settings, including the **lock PIN** and **edit PIN**. The folder is listed in `.gitignore`, so it's never committed or published. Booth Dashboard creates it with blank settings the first time it runs; `settings.example.json` shows what `data/settings.json` holds. Set the PINs in **Settings → PINs**; they're only ever stored in `data/settings.json`.
- **Building from source** (see **Installing from a fresh copy**): the built programs aren't kept in git either. Run `mac/build.sh` to build the menu bar app inside `Booth Dashboard.app` (and `bin/person-detect` for auto tracking), `ndi/build.sh` to build `bin/ndi-bridge` (NDI video), and in `companion-module`, `npm install` then `npm run package` to build the Companion module.

## Known limitations

- **The dashboard computer must be a Mac.** The menu bar app and the NDI helper are macOS only. The server is plain Node.js and may run elsewhere, but that isn't tested.
- **For a trusted local network only.** There are no user accounts and no HTTPS: anyone who can reach the dashboard's address can open it, and Operate mode needs no PIN. The edit PIN and lock PIN only keep honest people out, and they're stored in plain text in `data/settings.json`. Don't expose the dashboard's port to the internet.
- **Screens must be on the same network** as the dashboard computer, and they stop responding if it sleeps, quits or loses the network.
- **The full Companion variable list** is read from the same connection Companion's own web page uses, which isn't a public API and may change between Companion versions. Adding variables by name always works.
- **Live button pictures need Companion's Satellite API** with subscriptions allowed; without it, buttons still work but show your own design only.
- **NDI video is for confidence monitoring:** it's compressed and runs a little behind the program feed. It needs the NDI runtime on the dashboard computer.
- **Webpage widgets:** some websites refuse to be shown inside another page, and “verify you're human” checks may loop inside a page on an iPad.
- **Auto tracking** needs a Mac (it uses Apple's Vision framework) and has been tested against Canon's control protocol and simulated cameras; tune the follow speed for your room.
- **Liquid Glass and similar effects** depend on the browser; Safari doesn't report the Reduce Transparency setting, so the glass can't follow it.
- **Tested on one setup:** a Mac running Companion, with iPads in Safari as the screens. Other browsers and setups should work but have had less testing.

## About

Booth Dashboard is an independent project. It is not affiliated with, sponsored by or endorsed by Bitfocus AS; “Bitfocus” and “Companion” are their names, used here only to describe what this works with. It was built with AI assistance.

## License

Booth Dashboard is released under the **MIT License**. Copyright (c) 2026 North Coast Church. See `LICENSE` for the full text. Third-party code and libraries, and their licenses, are listed in `NOTICE.md`.
