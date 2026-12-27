# Mr Patton’s Daily Review

A browser-based phonics routine for primary classrooms. Review sounds and spellings, blend words one box at a time, then read connected sentences. The teacher controls the pace. Students do not need accounts.

## A five-minute review

1. Choose **Graphemes** and open the settings cog. Select your levels and choose **5** for the review length. Leave both spelling filters blank to practise all selected sounds.
2. Choose **Words**. In settings, enter `sh, ch` under **Include any**. Tap the picture to hear the word. Hide the picture for a listening task, then use **Reveal next** to blend from left to right.
3. Choose **Sentences** and select levels and difficulty. Use **First word** to start guided reading or tap the card to hide the whole sentence. Reveal the rest for a fluent reread.

Each activity keeps its own settings. The spelling filters use exact graphemes, so `sh` selects a single sh box. Use `a_e` for a split digraph. **Exclude** wins when a word matches both filters.

## Classroom controls

| Control | What it does |
| --- | --- |
| Back and Next | Revisit a card or move forward. The counter follows the card being shown. |
| Review length | Choose 5, 10, 15, 20 or Unlimited. A short set stops at the number of matching items. Press Next on the last card to start a fresh set. |
| Sound box | Flip the spelling. Tap the slot underneath for its sound label or use the speaker for audio. |
| Reveal next | Show the next hidden box or one more word of the sentence. |
| Reveal all and Hide all | Show or conceal the spellings or sentence. Sound labels stay independent. |
| Flag | Mark a record for checking. Find and remove flags in Settings. |
| Fullscreen | Expand the review where supported. Press Escape to leave fullscreen. |

On narrow screens, swipe across a long row of boxes. The picture and speakers remain available. On desktop, use the [keyboard shortcuts](ACCESSIBILITY.md).

### Save a reusable review

Choose the settings for one activity. Enter a name such as **Week 3 blends** under **Save as preset** and select **Save & continue**. Entering the same name replaces that preset. To reuse one, select it under **Load preset**, check the choices and save. **Reset defaults** previews the defaults. Closing the dialog without saving discards filter changes.

Settings, presets, flags and the last character selection stay in the current browser profile. They are shared with other people using that profile. Avoid student names in preset titles. If browser storage is unavailable, settings last until reload. No analytics or third-party scripts are required.

## Run locally

Download or clone the full repository. From its top-level folder, run the following command with Python 3 installed.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [the local review](http://127.0.0.1:8000/) in a browser. Opening the HTML file directly may block the JSON requests. Stop the server with Control+C.

For static hosting, publish the repository root with the existing file names and folder structure. No build step is required. Review the rights to distribute the artwork, audio and teaching material before hosting elsewhere.

## Maintenance

- [Data guide](DATA.md) covers FileMaker exports, validation and smaller deployment copies.
- [Accessibility notes](ACCESSIBILITY.md) cover keyboard use and device checks.
- [Change history](CHANGELOG.md) summarises the classroom improvements.

For an optional automated browser check, install Python Playwright in a development environment.

```sh
python3 -m pip install playwright
python3 -m playwright install chromium
python3 tools/smoke.py
```

The check uses a temporary local server and an isolated browser profile. It assumes the teaching library includes at least five words containing `sh` without `ee`, and at least one word with `i_e`.
