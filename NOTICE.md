# NOTICE

Booth Dashboard
Copyright (c) 2026 North Coast Church. Licensed under the MIT License (see `LICENSE`).

Booth Dashboard includes or depends on the following third-party work. Their own licenses apply to them.

## Auto tracking (from Churchfront Video)

- Files: `tracker.js` and `vision/person-detect.swift` are adapted from Churchfront Video's auto tracking (`Sources/CueVideo/Tracker.swift`, `Sources/CueVideo/Identity.swift`, `Sources/CueATEM/PTZ.swift`), changed to run in Node.js and as a separate helper.
- License: Apache License 2.0 — https://www.apache.org/licenses/LICENSE-2.0
- Source: https://github.com/Churchfront/churchfront-video
- Churchfront Video, Copyright 2026 Churchfront LLC. "Churchfront" is a registered trademark of Churchfront LLC; Booth Dashboard isn't affiliated with or endorsed by Churchfront. Canon and PTZOptics are trademarks of their owners.

## Material Icons (Google)

- Files: `public/fonts/MaterialIcons-Regular.woff2`, and the icon names in `public/js/material-icons.js`
- License: Apache License 2.0 — https://www.apache.org/licenses/LICENSE-2.0
- Source: https://github.com/google/material-design-icons

## Simplex noise (Ashima Arts / Stefan Gustavson)

- File: `public/js/liquid.js` (the `snoise` function in the Liquid Color shader)
- License: MIT

```
Copyright (C) 2011 Ashima Arts. All rights reserved.
Copyright (C) 2011-2016 by Stefan Gustavson

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## Companion module dependencies (`companion-module/`)

Installed with `npm install`; not stored in this repository.

| Package | Version | License |
|---|---|---|
| @companion-module/base | 2.2.2 | MIT (Bitfocus AS) |
| colord | 2.13.0 | MIT |
| zod | 4.6.7 | MIT |
| @companion-module/tools (build only) | 3.2.1 | MIT |

The build tools bring in further packages; their licenses are listed in `companion-module/package-lock.json`. When you build the module (`npm run package`), Companion's build tool writes a `LICENSE` file into the package listing the packages it includes; keep it with the package if you share it.

## Node.js (in the downloadable app)

- Files: `Booth Dashboard.app/Contents/MacOS/node-arm64` and `node-x64`, the official Node.js builds for macOS, unmodified (added by `mac/package.sh`; not stored in this repository)
- License: MIT (Node.js contributors / OpenJS Foundation). Node.js also contains third-party components under their own licenses.
- The full license text, including those components, is in the app at `Contents/Resources/Node.js-LICENSE`, copied from the Node.js release.
- Source: https://nodejs.org

## NDI

`ndi/ndi-bridge.c` loads the NDI runtime (installed separately by the user from ndi.video) at run time and declares the small part of the NDI SDK interface it uses. No NDI code is included. NDI® is a registered trademark of Vizrt NDI AB.

## Bitfocus Companion

No code was copied from Bitfocus Companion. Booth Dashboard talks to Companion as a separate program: over its HTTP API (`server.js`), its Satellite API (`satellite.js`), and the web socket its own web interface uses to list variables (`companion-catalog.js`, read-only). The Companion module in `companion-module/` is original code written against Bitfocus's `@companion-module/base` library (MIT, listed above). Bitfocus Companion is © Bitfocus AS; "Companion" and "Bitfocus" are used only to describe what this works with.

## Design references

The editor's look and behaviour follow patterns from these projects. None of their code is included. `docs/DESIGN.md` says what each is used for.

- shadcn/ui — https://github.com/shadcn-ui/ui (MIT)
- Base UI — https://github.com/mui/base-ui (MIT)
- Sonner — https://github.com/emilkowalski/sonner (MIT)
- cmdk — https://github.com/dip/cmdk (MIT)
- NumberFlow — https://github.com/barvian/number-flow (MIT)
- BoardUI — https://github.com/BoardUI/boardui (MIT)
- Animate UI — https://github.com/imskyleen/animate-ui (MIT with Commons Clause; ideas only)
