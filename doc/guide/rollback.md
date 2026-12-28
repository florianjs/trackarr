# Rolling Back

An update went wrong: the site does not start, the tracker is down, a feature you rely on is broken. This guide puts the server back on the release it ran before, then forward again once a fixed release is out.

It applies to the single-server install (`docker-compose.prod.yml`), and goes back as far as v1.5.0.

## The Short Version

```bash
cd /opt/trackarr
sudo ./scripts/rollback.sh --list     # where you are, where you can go
sudo ./scripts/rollback.sh v1.6.2     # go back to that release
```

The script says what it is about to do and asks you to type `rollback`. The version running now is not touched until the older one is ready: if it cannot be prepared, everything stays as it was.

## What Happens on Each Update

`sudo ./scripts/install.sh` keeps what a rollback needs before it builds the new version:

| Kept | Where | How long |
| --- | --- | --- |
| The app and tracker images of the version running now | Docker, as `trackarr:vX.Y.Z` and `trackarr-tracker:vX.Y.Z` | The last two versions |
| A dump of the database | `/var/backups/trackarr` | As long as your other [backups](./backup-restore.md) (14 days by default) |

Going back to a version whose images were kept takes seconds. Any other release is built again from its git tag, which takes 5 to 10 minutes with the site still up. Images are only kept when the app and the tracker are both healthy: a broken version is not worth going back to.

::: tip You update by hand?
If you run `docker compose ... up -d --build` yourself instead of the installer, keep the current version first, after `git pull` and before the build:

```bash
sudo ./scripts/rollback.sh --save
```
:::

## When the Database Changed

**Federation pilot** · Follow the [federation rollback procedure](./federation-release.md#pause-without-losing-writes) first. The script refuses an in-place rollback to a target that removes or changes federation SQL or source monitoring migrations. A pre-pilot dump would discard later withdrawals, moderation decisions and local activity.

**Legacy imports** · When legacy imports are disabled, the script requires a target that supports the legacy import setting. For older targets it checks the live policy again with the app and tracker stopped, and checks the policy in any backup during scratch verification. If the final check cancels the rollback, the script restores the original checkout and starts the original containers that were running. In deployments with several app instances, keep traffic on versions that enforce the setting.

Some releases change the database: a new table, a new column. `--list` marks them with *the database changed since*, and the script stops and asks you to choose, because an older version cannot simply run on a newer database.

**Restore a dump for disaster recovery only.** Replacing the database discards all later writes, including accounts, torrents and ratio changes.

```bash
sudo ./scripts/rollback.sh v1.6.2 --backup /var/backups/trackarr/trackarr-db-20261217-101500.sql.gz
```

The backup is loaded into a scratch database first, to prove that it restores, and the current database is dumped before it is replaced. When rollback stops the app for the legacy-import check, the safety backup covers the database and the uploads volume stays in place. For an encrypted backup, add `--identity FILE` with your [age private key](./backup-restore.md#encrypting-backups).

**Keep the current data.** Going back to 2.5.5 or later, nothing is lost: what only the newer version uses, such as custom pages, stays in the database, unused, and is there again after the next update.

```bash
sudo ./scripts/rollback.sh v2.5.5 --keep-database
```

A dump is made first here too, so you can still change your mind and restore it.

Until you update again, do not run `install.sh` and do not rebuild the older version yourself: it would try to remove what it does not know, and refuse to start. Never accept that removal if you are asked.

Before 2.5.5, the older version removes the tables and columns it does not recognise when it starts. If they hold data, it refuses to start instead.

::: warning Read the release notes
The script compares the database structure of the two versions. It cannot know about a step done by hand, such as a variable renamed in `.env`: if the release you are leaving had **Upgrade notes**, undo them too.
:::

## Going Forward Again

After a rollback the code stays on the release you chose, and nothing updates by itself. Once a fixed release is out:

```bash
cd /opt/trackarr &&
git checkout main &&
git fetch --tags origin &&
git merge --ff-only "$(git describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' origin/main 2> /dev/null || echo origin/main)" &&
sudo ./scripts/install.sh
```

Read its notes first in **Admin → Security → Version & Updates**. To go back further instead, run `git checkout main` first: releases older than the script do not contain it.

Updating installs the newest release: while the only one available is the broken one, stay where you are.

## If the Rollback Itself Fails

| Message | What to do |
| --- | --- |
| `Rollback cancelled: the version that was running still is` | The older version could not be built, or its tracker image is empty (v1.6.1 can be, see [#162](https://github.com/florianjs/trackarr/issues/162)). Choose another one with `--list` |
| `Files of /opt/trackarr were edited by hand` | `git status` shows them. `git stash` puts them aside, `git stash pop` brings them back |
| `... is installed but not healthy after 3 minutes` | The logs are shown above the message, and the command that returns to the version you left below it. *Data loss* in the logs after `--keep-database`: the older version refuses to delete data, so return, then use `--backup` |
| `The restore failed: the database ... is now EMPTY or incomplete` | The app is left stopped on purpose. Restore the newest file of `/var/backups/trackarr`, made just before: see [Restoring](./backup-restore.md#restoring) |

## By Hand

The script wraps these commands. They are enough when the database did not change between the two versions:

```bash
cd /opt/trackarr
git fetch --tags
git checkout v1.6.2
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps    # app and tracker: healthy
```
