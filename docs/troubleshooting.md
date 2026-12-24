# Troubleshooting

The most common problems and how to fix them, all from the EasyArr dashboard. Can't find yours?
Use **Get help with AI** (see [Getting help](getting-help.md)).

## Setup

### The VPN doesn't connect

EasyArr shows what went wrong under **Connect** in the VPN step (or **Settings** → **VPN**). The
most common messages:

- **The key isn't right** or **Username or password was refused**: copy the key or login again
  from your VPN provider's website. For most providers this is *not* your normal account password
  but a separate VPN login. The [VPN guide](vpn/README.md) for your provider shows where to find it.
- **No server matches your choice**: pick another country, or turn off **Port forwarding** or
  **Free plan** if you don't need them.
- **Couldn't reach the VPN server**: try again in a few minutes, or pick another country.
- **Your home IP is NOT hidden**: EasyArr has stopped all downloads and searches, and the home
  screen says **Downloads stopped**. Check the settings against the guide or enter new ones, then
  press **Test again**. Downloads start again when a test passes. A restart does not start them.
- **Downloads stay stopped: no answer to the check**: an earlier test saw your home address, and
  this one couldn't look it up. Check that your internet works, wait a few minutes, then press
  **Test again**.

While the VPN is down, downloads stop. That's on purpose: the kill switch makes sure nothing goes
out without the VPN.

### Connecting the apps (Finish step) didn't work

1. Wait five minutes and press **Try again**. EasyArr already waits up to 10 minutes for apps that
   are still starting. A very slow server can need longer after an install or update.
2. If the same line keeps failing, press **Get help with AI** above the list.
3. If you need to, press **Finish anyway**. You can repair the connections later in
   **Settings** → **Advanced** → **Repair connections**.

## On the home screen

### "The VPN isn't set up" or "The VPN isn't connected"

EasyArr can't search or download without the VPN. You can still watch what you already have.

1. Right after a restart or an update, wait a few minutes: the VPN connects again by itself.
2. Still there? Press **Check the VPN**. If you have no VPN there yet, set it up with the
   [VPN guide](vpn/README.md).
3. If you have one, press **Test again**. The message says what's wrong, see
   [The VPN doesn't connect](#the-vpn-doesnt-connect).

### "Not answering: …"

An app isn't responding. Most of the time it's still starting (right after an update or a restart
of your Umbrel, this can take a few minutes, on a slow server 10 minutes).

1. Wait 10 minutes.
2. Still there? Restart EasyArr: on your Umbrel's home screen, right-click (or long-press) the
   EasyArr icon → **Restart**.
3. Still there after a restart? Use **Get help with AI**.

### "Some connections didn't work"

Press **Repair connections**. It runs the setup's connection step again and explains what's wrong.
Repairing never changes settings you made yourself in the apps.

### "New API key in: …"

An app has a new **API key**, for example because somebody pressed the reset button for it in the
app's settings. EasyArr and the other apps still use the old one, so searches, downloads and requests
through this app don't work.

1. Restart EasyArr: on your Umbrel's home screen, right-click (or long-press) the EasyArr icon →
   **Restart**. EasyArr then reads the new key, and the message goes away.
2. Press **Settings** → **Advanced** → **Repair connections**. The other apps then get the new key.

### "Search sites can't be reached"

Your search sites (indexers) aren't answering through the VPN. Often it's the site itself, or the
VPN server is blocked by that site.

1. Wait 15 minutes: EasyArr tries the sites again by itself.
2. If it stays: pick another VPN country in **Settings** → **VPN**.
3. **Settings** → **Search sites** shows which site fails and since when. Some sites block VPNs or
   bots: remove that site there and add another one (see [Search sites](indexers.md)).

### "EasyArr went back to a backup of its settings"

A file with EasyArr's settings was damaged, for example by a power cut. EasyArr used its newest
automatic backup. Your movies, shows and apps are still there.

1. Look through **Settings**. If you changed something after the date in the message, change it again.
2. If the home screen names a Usenet provider or indexer, enter its password or API key again under
   **Settings → Usenet**.
3. You don't need to close the message: it goes away after a week.

If the setup opens instead and says that EasyArr lost some of its own settings, there was no
automatic backup. Answer the questions again, with the same username and password as before. What you
changed in the apps themselves stays.

### "Update EasyArr to continue"

Your settings were saved by a newer version of EasyArr than the one that is installed now. The
installed version can't read them, so it changes nothing. Install the update for EasyArr from the
Umbrel App Store. If you don't see an update, look again later.

### "Storage is almost full"

Your Umbrel's disk has less than 10 % free. Delete movies or shows you've watched (in Jellyfin, or
in Sonarr/Radarr with **Delete files**), or move them to another drive.

### "The disk is full"

Nothing can be saved now: no downloads, no settings and no backups. What EasyArr saved before stays
as it was.

1. Delete movies or shows you've watched (in Jellyfin, or in Sonarr/Radarr with **Delete files**).
2. Empty the **Trash** in **Files** on your Umbrel. Files in the Trash still use space.
3. Do again what didn't work. If you were restoring a backup, restore the same backup again.

### "The disk can't be written to"

Your Umbrel can read its disk, but it can't save anything on it. This often happens after a disk
error.

1. Download a backup in **Settings → Backups**. This works without writing to the disk.
2. Restart your Umbrel (the whole device, not only EasyArr).
3. If the message comes back, the disk may be broken. Copy what is important to another drive.

### "EasyArr doesn't have the right password for Cleanuparr"

EasyArr lost its password for Cleanuparr, and Cleanuparr is set to ask everybody for it. A restart
of EasyArr doesn't help.

1. If you have a backup from before the problem, restore it in **Settings → Backups**.
2. If not, download a backup in **Settings → Backups**, uninstall EasyArr, install it again and
   restore that backup. Your movies, shows and music stay.

Until then, everything works except the clean-up of stuck downloads.

## Downloads

### A request never starts downloading

Look at **Needs your attention** on the home screen. EasyArr explains there why something hasn't
arrived:

- **Nothing found yet**: your search sites don't have it (yet). EasyArr keeps searching by itself;
  **Search now** searches right away. Adding more search sites helps most.
- **Only in another language or a lower quality**: press the button (for example **Download that
  version**) to take it anyway.
- **A download is stuck**: press **Try another version**. EasyArr removes it and looks for another
  one.

### A torrent is stuck on "Downloading metadata"

The EasyArr home screen shows this as **Getting ready**. A torrent that found nobody to download from
shows **No sources right now**.

Nobody shares this torrent at the moment. EasyArr removes torrents that are stuck for too long by
itself and searches for another one, usually within 15–30 minutes.

### Torrents download slowly

1. Check how many people share the file: in **Advanced** mode, open **qBittorrent** and look at
   **Seeds**. Few seeds means slow, whatever you do.
2. Use a VPN with **port forwarding** if you can. It lets other people connect to you, which often
   makes torrents much faster. See [Port forwarding](vpn/README.md#port-forwarding-in-plain-words).
3. Try another VPN country in **Settings** → **VPN**. A server close to you is usually faster.

### Usenet downloads fail

Check your Usenet provider in **Settings** → **Usenet** and press **Test this provider**. "The username,
password or API key was refused" means the login is wrong. "No answer in time" usually means the port
is wrong. See [Tests fail?](usenet-101.md#tests-fail)

## Watching

### I can't sign in to Jellyfin or Jellyseerr

Use the username and password from the setup's **Account** step. If you changed the password later in
**Settings → Account**, use the new one. The username is **not**
"EasyArr": it's the name you typed in that step. EasyArr shows it under the **Watch** and
**Request** tiles on the home screen, and in **Settings → Account**.

Jellyfin doesn't list the users on its sign-in page. That's normal: type the username yourself.

Changed the password a moment ago? Then every device needs the new one. If the change stopped half
way, see [Change a password](family-accounts.md#change-a-password).

Family members get their own accounts, see [Family accounts](family-accounts.md).

### My TV or phone can't find the Jellyfin server

Some devices don't understand `umbrel.local`. Use your Umbrel's IP address instead, for example
`http://192.168.1.20:39096`. Your router's list of connected devices shows the IP address.

Away from home, Jellyfin only works through Tailscale, see
[Remote access with Tailscale](remote-access-tailscale.md).

### "Open in Sonarr" in Jellyseerr doesn't open

Jellyseerr's **Open in Sonarr** and **Open in Radarr** buttons go to `umbrel.local`. Jellyseerr
can store only one address for each app, so the buttons don't work when you opened Jellyseerr
through an IP address or through Tailscale. Open Sonarr or Radarr from the EasyArr home screen
instead.

The buttons show up only after Jellyseerr's daily check of Sonarr and Radarr. A new request may
have no button for up to a day. That's normal.

### Videos stop and buffer

Your Umbrel may have to convert the video while it plays (**transcoding**), which needs a lot of
power without a graphics chip, see [System requirements](system-requirements.md#graphics-gpu).

1. In the Jellyfin app, choose a lower quality while the video plays (the ⚙ button).
2. Pick the **Save space** quality in **Settings** → **Libraries & quality**, so future downloads
   are smaller and play directly on more devices.

### There are two Jellyfins

If the official Umbrel Jellyfin app is installed too, you have two separate libraries. See
[Two Jellyfins](two-jellyfins.md).

## Backups

### A restore asks for a password

The backup was made with **Protect with a password** on. Without that password the file can't be
opened. See [Backups](backup-restore.md).
