# Maintaining the teaching library

Keep a copy of your FileMaker export before making changes. The app reads three files in `data/`. It accepts UTF-8 and UTF-16 with a byte order mark. A missing or unreadable file leaves the other activities available.

| File | Structure | Important fields |
| --- | --- | --- |
| `graphemes.json` | Array | `grapheme`, `level`, `word`, `sound_url`, `label_url` |
| `words.json` | Array or object containing a `Words` array | `WordID`, `Word`, `Level`, `GraphemeCount`, `Graphemes`, `ImageURL`, `WordAudioURL` |
| `sentences.json` | Array | `SentenceID`, `Sentence`, `Level`, `Difficulty`, optional `Image_URL` |

## Check a new export

1. Replace the relevant JSON files. Keep IDs stable and use the exact capitalisation of each media path relative to the page.
2. Give each word one entry per sound box. Include `Grapheme`, `Position`, `LabelURL` and `SoundURL`. Keep `GraphemeID` for matching the source record. Start positions at 1 and number consecutively. The app sorts by position and filters by the actual number of boxes.
3. Run `python3 tools/validate.py` from the project root. A non-zero exit indicates findings or a file that could not be processed. Multiple findings can belong to the same word.
4. Check flagged entries against your teaching sequence. Test the picture, whole word, individual sounds and labels in the browser. The validator checks references for missing values. It cannot assess pronunciation, check media contents or decide which spelling representation to teach.

### Split digraphs

For `bike`, enter `b`, `i_e`, `k`. Revealing `i_e` draws the e after the following sound box. The validator reconstructs the spelling using that same rule. Check for a doubled e when the next box already includes one.

### Optional compact deployment

Run `python3 tools/export_utf8.py ../phonics-compact` with a new output directory. The script verifies that each compact copy parses to the same records and leaves the original files untouched. To deploy the copies, place all three generated files in the hosted site's `data/` directory. Rebuild the copies after each new export.

### Troubleshooting

- **No matching cards** — clear the spelling filters or broaden levels, length or difficulty.
- **One activity fails** — check that the corresponding file parses and is available over HTTP.
- **Missing image or sound** — compare the path and filename case with the media file on the host.
- **Old data after an update** — reload the page and check the hosting cache. The browser revalidates JSON on load.
