# Upload Assistant

Creating a good torrent takes many steps: build the `.torrent`, run MediaInfo, take screenshots, host them, write the description. The upload assistant does all of it from one file or folder, in the browser or from a terminal.

| Step | What happens |
| --- | --- |
| `.torrent` | Private, with your personal announce URL, and a `source` tag (the tracker's host) so the same files shared elsewhere get another info hash. The tracker keeps the same info hash: you seed the file you just created. |
| MediaInfo | Read from the largest video: container, duration, size, every video, audio and subtitle track. The full report goes in a spoiler, without your local path. |
| Screenshots | Spread over the video (intro and credits skipped), hosted on [Pixhost](https://pixhost.to). Tick **Adult content** to file them as NSFW there. |
| Description | Choose any of the nine interface languages. The editable BBCode includes the title, source, release group, tracks, screenshots and file list. |
| Publish | Name, category, tags, IMDb/TMDb/TVDB IDs, and the torrent goes to the tracker (moderation rules apply as usual). |

After publishing, open the torrent and select **Edit → Tags** to add or remove tags. Choose up to 20 tags from the site’s list and select **Save changes**. Clear every checkbox to remove all tags. Moderators and administrators can also edit tags on other members’ uploads.

Already have `.torrent` files? [Cross-seed or recover a tracker](./cross-seed) from an existing collection.

## In the browser

**Home → Upload assistant** (also linked from the upload window), or `/upload/assistant`.

Drop a file or a folder, or pick one. Everything runs in your browser: the files are never sent to the tracker, only the screenshots (relayed to Pixhost) and the `.torrent`.

- MediaInfo comes from [mediainfo.js](https://github.com/buzz/mediainfo.js) (WebAssembly).
- Screenshots use the browser's own decoder. For what it cannot play (HEVC in MKV, AVI, old codecs...), the assistant loads [ffmpeg.wasm](https://ffmpegwasm.netlify.app) (about 30 MB, once) and reads the file in place: nothing is copied into memory.
- Hashing reads the files piece by piece: a 50 GB release works, at the speed of your disk and browser (slower than a native client).

The assistant extracts the title locally, including from names like `[Group] Show - 03 [1080p].mkv`. If an administrator has enabled [AniList or TVmaze](./posters.md#anime-and-cartoons), check the **Title** field and choose a search service. Only that service receives the search. An unambiguous match fills in the title and suggests a poster. Otherwise, choose a result from the list. This also applies to AniList searches for season 2 and later when the title does not contain the season number. The generated description uses the year and synopsis when available. Your own notes, edited description, selected poster and torrent name are preserved.

Once published, **Download the .torrent** and add it to your client, saving to the folder that holds the files: it checks them and starts seeding at once.

## From a terminal

For large releases or batches, `trackarr-upload.mjs` does the same, faster. Download it from the assistant page (`/tools/trackarr-upload.mjs`). It needs **Node.js 20+**, **ffmpeg** and **mediainfo** in the `PATH` (without mediainfo it still works, with a shorter description).

Authorize the CLI once using the browser link and code it prints:

```sh
node trackarr-upload.mjs auth login --url https://tracker.example
node trackarr-upload.mjs "/data/Example release" \
  --url https://tracker.example --category "Movies/HD" --lang fr
```

`--dry-run` writes the `.torrent` and its description locally. Add `--yes` to
an automated publication job. If ffmpeg is built with zimg, HDR screenshots
are tone-mapped. For first-time login on a seedbox, automation and older
scripts that use a key, see [Upload CLI with OAuth](../integrations/rest-cli.md).

## Descriptions in BBCode

Torrent descriptions accept BBCode as well as Markdown: a description using BBCode tags (`[b]`, `[url]`, `[img]`, `[spoiler]`...) is rendered as BBCode, any other as Markdown. Supported: `b i u s`, `center left right`, `size=1-7`, `color`, `url`, `img`, `quote`, `code`, `spoiler`, `list` / `[*]`, `hr`. Everything is escaped and sanitized; links and images must be `http(s)`.

Descriptions can hold up to 50,000 characters, room for a full MediaInfo report.

## Server side

| Variable          | Description                                                     | Default                          |
| ----------------- | --------------------------------------------------------------- | -------------------------------- |
| `PIXHOST_API_URL` | Image upload endpoint, for a proxy or tests                     | `https://api.pixhost.to/images`  |

The tracker relays screenshots to Pixhost for the browser (`POST /api/upload-assistant/screenshot`, 30 per minute, 10 MB each, JPEG/PNG/WebP checked by content): the page's security policy lets it talk to the tracker only. The page needs `'wasm-unsafe-eval'` in the Content Security Policy for WebAssembly (it allows compiling WebAssembly, not `eval()` of JavaScript); the tracker sets it.
