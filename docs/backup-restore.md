# Backups: keep your setup safe

An EasyArr backup holds **your setup, not your movies**. If your Umbrel breaks, or you reinstall
EasyArr, a backup brings everything back in a few minutes: your answers from the setup, your
account, your VPN, the connections between the apps, and what Sonarr, Radarr, Lidarr, Prowlarr
and Jellyfin remember.

## What's in a backup

| Comes back exactly as it was | Set up again from your answers | Never in a backup |
|---|---|---|
| Your answers, account and VPN settings | qBittorrent | Your movies, shows and music |
| Sonarr, Radarr, Lidarr: your shows, movies and artists, history, settings | SABnzbd | Downloads that aren't finished |
| Prowlarr: your search sites | Bazarr | |
| Jellyfin: users, what you watched, libraries, settings | Jellyseerr (past requests are not kept) | |
| | Cleanuparr, Recyclarr, Unpackerr | |

"Set up again" means EasyArr connects those apps the same way the setup did. On a new install, changes
you made by hand inside them are not kept. This is also true for changes to the quality profiles that
EasyArr made in Sonarr and Radarr ("EasyArr (…)"); a profile you made yourself comes back. If you
restore on an EasyArr that is already set up, these apps stay as they are now. If another version of
EasyArr made the backup, EasyArr also sets its own quality profiles up again.

Your media files stay in **Files → Home → EasyArr → media** on your Umbrel. They are not touched by a
backup or a restore. To keep a copy of them, copy that folder to another drive.

## Download a backup

![Settings → Backups: download a backup, automatic backups and the list of saved backups](images/settings-backups.jpg)

1. Open EasyArr → **Settings** → **Backups**.
2. Leave **Protect with a password** on and pick a password. Write it down somewhere safe:
   without it, the backup can't be opened, not even by EasyArr.
3. Press **Download backup**. It takes about a minute: each app makes its own backup first.
4. Keep the file (it ends in `.easyarr`) somewhere other than your Umbrel, for example on your
   computer or a USB stick.

If an app couldn't make its own backup, EasyArr still gives you the file and names the app. See
[This backup is not complete](#this-backup-is-not-complete).

Why a password? The backup contains your VPN key and your passwords. With a password, the file is
encrypted (AES-256), so anyone who finds it can't read them.

## Automatic backups

EasyArr makes a backup every day at 04:00 (your time) and keeps the newest 7. You can change the
time and how many to keep in **Settings → Backups**, or turn them off. If your device is off at that
time, the backup comes at the first chance: later the same day, or after two days without a backup
at any time of the day. The first automatic backup
comes on the day after you install EasyArr or restore a backup onto a new install. Automatic
backups from an earlier install of EasyArr stay in the folder until you delete them.
If you copy a downloaded backup into this folder, EasyArr leaves it there. It does not count
towards the limit or take the place of an automatic backup during recovery.

EasyArr always keeps the newest [complete](#this-backup-is-not-complete) automatic backup. If none of
the newest 7 is complete, the last complete one stays as an extra file until there is a newer complete one.
You can still delete it yourself.

If a power cut damages EasyArr's own settings file, EasyArr goes back to the newest automatic backup
by itself at the next start and tells you on the home screen.

If the disk is full or can't be written to, EasyArr can't make the backup. **Settings → Backups** then
shows why. The older backups stay. The page also tells you when the newest automatic backup is
[not complete](#this-backup-is-not-complete).

Automatic backups stay on your Umbrel, without a password, in **Files → Home → EasyArr → backups**. That
protects you from mistakes and broken apps, but not from a broken Umbrel. To keep a copy somewhere
else:

1. Open **Files** on your Umbrel → **EasyArr** → **backups**.
2. Select the newest file → **Download**.
3. Store it somewhere other than your Umbrel.

Or download a password-protected backup from **Settings → Backups** (above).

## This backup is not complete

Sonarr, Radarr, Lidarr, Prowlarr and Jellyfin each make their own backup, and EasyArr puts it in the
file. If one of them can't, its history and its own settings are not in the file. Everything else is.

- **Jellyfin** needs at least 5 GB of free space for its backup. Delete things you don't need until at least
  6 GB are free (see [The disk is full](troubleshooting.md#the-disk-is-full)).
- **Any app** can't make a backup when it isn't running, and Jellyfin can't make one while it scans your
  library. Check the home screen for problems, or wait a few minutes.

Jellyfin doesn't say why its backup failed. If less than 5 GB was free, EasyArr names both possible
reasons: the full disk and a busy Jellyfin.

Then download a new backup. Keep the older ones until you have a complete one.

## Restore a backup

You can restore at any time: from the first setup screen (**Restore from backup**) after a fresh
install, or later from **Settings → Backups**.

1. In the setup, press **Restore from backup**. In **Settings → Backups**, press **Restore from a
   backup**. Then press **Choose backup file** and pick your `.easyarr` file. (An automatic backup:
   press **Restore** next to it in **Settings → Backups**.)
2. If the backup has a password, enter it and press **Open backup**.
3. EasyArr shows what's in the backup. Check it, press **Restore this backup**, then **Restore**.
4. Keep the page open. You'll see each step: the apps restart while their data comes back, then
   EasyArr tests the VPN and connects all apps again. This takes a few minutes.
5. When it says **Your setup is back**, you're done.

Restoring replaces EasyArr's current settings with the ones in the backup. If the backup has
no VPN, the old VPN disconnects. Set one up in **Settings → VPN** before downloading.

### If something didn't work

- **"The backup changed"** means another tab uploaded a different file or someone replaced the
  file in Files. EasyArr stopped before restoring anything. Reload the page and check the file again.
- **"That password doesn't open this backup"**: check the password (upper and lower case count).
- **"This backup file is damaged"**: the file was cut off or changed, for example by an
  incomplete download. Try another copy.
- **"Made by a newer version of EasyArr"**: update EasyArr in the Umbrel App Store first.
- **"Your Umbrel's disk is full"** or **"The restore stopped before the end"**: free some space (see
  [The disk is full](troubleshooting.md#the-disk-is-full)), then restore the same backup again.
- **"EasyArr couldn't restore the backup of …"**: EasyArr set that app up again from your answers
  instead. It works, but its history from the backup is missing.
- **"… but without the history and settings of …"**: the app was missing when the backup was made (see
  [This backup is not complete](#this-backup-is-not-complete)). On an EasyArr that is already set up, the
  app stays as it is now. On a new install, EasyArr sets it up from your answers.
- **The VPN didn't connect**: open **Settings → VPN** and test it. Your VPN account may have
  changed since the backup was made.
- **Some connections need attention**: open **Settings → Advanced** → **Repair connections**.
