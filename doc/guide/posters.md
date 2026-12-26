# Posters

Each torrent can have a poster. It shows on the torrent page, and the home page lists the latest ones in a slider.

## Adding a poster

In the upload form or when editing a torrent (owner or staff), under **Poster**:

- **Choose an image**: PNG, JPEG or WebP, 10 MB at most.
- **Use the TMDb / IMDb id**: the poster of the title the media ids point at.
- **Search TMDB**: search by title and pick the right movie or show. Its TMDb id fills the media ids field when that is empty.

The TMDB options appear only when an administrator has configured a key, or when `TMDB_API_KEY` is set on the server.

## Automatic enrichment

Administrators can enable missing posters and landscape covers in **Administration → Integrations → Metadata**. A manual or scheduled scan considers eligible approved movie and TV releases that lack an enabled artwork. When a lookup is needed, Trackarr sends the release's TMDB identifier and the configured TMDB key from the server's IP address.

The server stores the downloaded image locally. A release, its torrent file, and its other metadata stay unchanged.

## Privacy

Posters are always served by your site, from `/uploads`:

- A TMDB poster is downloaded **once by the server** and stored with the torrent. Visitors' browsers never contact TMDB, so TMDB never sees who looks at what.
- Search results carry titles and years only, no TMDB image.
- TMDB does see the server's address and the identifiers it looks up. This includes the TMDB identifiers of eligible releases examined by a manual or scheduled enrichment scan. Without a key, nothing is ever sent to TMDB.

## Size

Every poster is re-encoded by the server: WebP, 500 px wide at most (never enlarged), metadata such as GPS position or camera model removed. A typical poster weighs 30 to 60 KB.

## Setup

1. Create a free account on [themoviedb.org](https://www.themoviedb.org/), then an API key at [themoviedb.org/settings/api](https://www.themoviedb.org/settings/api).
2. Choose one configuration method.

   - In **Administration → Integrations → Metadata**, save the TMDB access key. It is stored as an administration setting and takes precedence over a runtime key.
   - Set `TMDB_API_KEY` on the server for installation or runtime configuration.

3. To set the runtime key during installation, paste it when the installer asks for the *TMDB API key for posters* (Enter skips it). On an existing install, run `sudo ./scripts/install.sh` again, or add it to `.env` and restart the app:

```bash
cd /opt/trackarr
sudo sed -i '/^#\? *TMDB_API_KEY=/d' .env
printf '\nTMDB_API_KEY=%s\n' 'your-key' | sudo tee -a .env > /dev/null
sudo docker compose -f docker-compose.prod.yml up -d app
```

The installer keeps this value when you run it again. With `--yes` (no questions), pass it in the environment: `sudo TMDB_API_KEY=your-key ./scripts/install.sh --yes`.

## Panic mode

Panic mode encrypts posters along with the rest, since a poster shows what a torrent is. Restore brings them back.
