## Booth Dashboard

Controls the **Booth Dashboard** app (the iPad dashboard for Companion) from Companion buttons, triggers and schedules.

### Setting up

1. In Booth Dashboard, open **Settings** and make sure **Let Companion control the screens** is ticked.
2. Add this connection in Companion and enter the address of the computer running Booth Dashboard — **127.0.0.1** if it's this computer — and its port (normally **8080**).
3. Only if Booth Dashboard has an **edit PIN** *and* runs on a different computer from Companion: enter the PIN.

The connection turns green once it's talking to Booth Dashboard. Its drop-down lists (pages, screens, automation events, checklists) fill in by themselves and stay up to date as you change the dashboard.

### Actions

- **Go to page** — switch every screen, or one screen, to a page. Screens in Operate mode switch (with that page's transition); anyone editing just gets a notice. You can pick the page or type its name.
- **Next page / Previous page** — step through the pages in tab order (wraps around).
- **Show a message on screens** — a big banner across the top (Info, Warning or a pulsing Alert), for a set time or **until dismissed**. Operators can tap it or swipe it up to dismiss it. Variables work in the message.
- **Dismiss messages** — clears any message showing (handy for ones that stay up until dismissed).
- **Lock / unlock screens** — lock every screen or one screen, unlock it, or toggle. A locked screen shows a lock screen and asks for the **lock PIN** (set in Booth Dashboard: Settings, or the ☰ menu → Screen lock) before anyone can use it. Locking needs a lock PIN to be set. “All screens” also covers screens that connect later.
- **Identify screens** — shows each screen's name in big letters, so you can tell the iPads apart.
- **Switch Operate / Edit mode**
- **Reload screens** — refreshes the dashboard (unsaved edits are saved first).
- **Run an Automation event now** — the same as **Run now** in Booth Dashboard's Automation window (page switches, messages, locking / unlocking).
- **Reset a checklist** — unticks every item, on every screen.
- **Tick / untick a checklist item** — tick, untick or toggle one item (every screen sees it).
- **Auto tracking: start / stop a camera** — start, stop or toggle auto tracking on a camera that has an Auto tracking widget on the dashboard. Starting follows whoever is nearest the middle of the shot, with the framing picked here or the one set on the widget. Works even if no screen is showing the widget.
- **Auto tracking: change the framing** — Close, Waist, Full or Thirds (starts tracking if it isn't already).
- **Auto tracking: stop every camera**

Screens are listed by the names given in Booth Dashboard's **Screens** panel. A screen that isn't connected right now is marked *(not connected)*.

### Feedbacks

- **Auto tracking: camera is tracking** — while tracking at all, only while following someone, or only while it has lost them.
- **Auto tracking: camera is using a framing** — lights while that framing is in use.
- **Checklist is complete** — every item ticked.
- **Status Board: device is down / up** — from a Status Board widget's network checks (one device or any).
- **Screen is on a page** — for any screen, every connected screen, or one screen.
- **Screen is connected**
- **Screen is in Operate / Edit mode**
- **Screen is locked** — for any screen, every connected screen, or one screen (purple by default).

### Variables

- `screens_connected`, `screens_operate`, `screens_list`, `screens_locked`, `cameras_tracking`, `devices_down`
- For each auto tracking camera (named after it): `track_…_tracking`, `track_…_status` (e.g. Following, Lost them, Stopped) and `track_…_framing`
- For each checklist: `checklist_…_done`, `checklist_…_total` and `checklist_…_progress` (e.g. 3/7)
- For each Status Board network check: `device_…` (e.g. OK 12 ms, or Down)
- For each screen (named after it, e.g. `front_of_house_ipad`): `page_…` (the page it's showing), `mode_…`, `connected_…` and `locked_…`

### Presets

- **Auto tracking** — per camera: a Track / Stop button (green while following, amber when it has lost them) and Close / Waist / Full / Thirds buttons (lit while in use), plus Stop all tracking.
- **Checklists** — per checklist: shows its progress, green when complete, press to reset.
- **Status Board devices** — per network check: shows its status, green while answering, red when not.
- **Pages** — one button per page: switches every screen to it and lights while any screen shows it.
- **Screens** — one button per screen: shows the page it's on, green while connected, press to identify it.
- **Navigation & tools** — previous / next page, identify, reload, message and dismiss-message buttons.
- **Screen lock** — Lock all, Unlock all, a lock / unlock toggle, and one lock toggle per screen. They turn purple while locked.
