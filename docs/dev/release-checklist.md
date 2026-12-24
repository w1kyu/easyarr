# Release checklist (real Umbrel)

Walk through this list on a real Umbrel before you announce a release (SPEC §20). CI already
tests the stack in Docker on amd64 and arm64. This list covers what CI can't: umbrelOS itself, a
real VPN, real downloads and a real browser. Test on x86 and on ARM (for example a Raspberry Pi 5)
when you can.

> **What you'll need**
>
> - An Umbrel with the **w1kyu Apps** store added, see
>   [Getting started](../getting-started.md#1-add-the-w1kyu-apps-store-to-your-umbrel).
> - At least one VPN account. Best: one from each group in the wizard (**Best for torrents**,
>   **Also works** and **Custom**). If you have only one, test that one and write down which.
> - A `.easyarr` backup file from the previous version (step 3 makes one).
> - About 1–2 hours. Most of it is waiting for installs and downloads.
>
> Write down the version, the device (x86 or ARM) and the date. Note every problem with a
> screenshot. A failed item blocks the announcement, not the release itself.

## 1. Fresh install

1. If EasyArr is installed: right-click it on the home screen → **Uninstall**. This deletes its
   data. Make a backup first if you want to keep it (**Settings → Backups → Download backup**).
2. **App Store → w1kyu Apps → EasyArr → Install.** Wait until the icon stops loading.
3. Open EasyArr.

- [ ] The setup opens at **Welcome to EasyArr**, with no error.
- [ ] **Checking your Umbrel** shows your memory and disk space, and the numbers look right.

## 2. Setup wizard

Go through every step. Use the **"What's this?"** links on the way: each must open the right
guide section.

- [ ] Account: a weak password is refused, a strong one is accepted.
- [ ] VPN (**Best for torrents**, e.g. ProtonVPN, AirVPN, PIA): the connection test shows
      the VPN's country, **"Your home IP is hidden"** and port forwarding as the guide says.
- [ ] VPN (**Also works**, e.g. NordVPN, Surfshark): connects; port forwarding shows as off.
- [ ] VPN (**Custom**, a WireGuard file from your provider): connects.
- [ ] A VPN that exits at home (for example a WireGuard server on your own router): the test fails and
      a running download stops. After a test with a real VPN passes, it goes on. Do this on x86 and on
      ARM: it needs the kernel module `xt_owner`.
- [ ] A wrong VPN key gives a plain error with a fix, not a crash or a spinner that never ends.
- [ ] Download method, search sites, Usenet (if you have it) and language steps save and go on.
- [ ] **Connect everything**: every line turns green (Recyclarr may need a minute). No step fails.

## 3. First request, first download

1. Open the request page (**Jellyseerr**, port 39055) and sign in with your EasyArr account.
2. Request one small, legal test item, for example a public-domain movie such as _Night of the
   Living Dead_ (1968).

- [ ] The request shows up in EasyArr's dashboard under **Downloads**.
- [ ] The download starts and finishes. qBittorrent or SABnzbd shows it, through the VPN.
- [ ] It appears in **Jellyfin** (port 39096) with a poster, and plays.
- [ ] Subtitles: Bazarr finds one in your language (or says why it couldn't).
- [ ] **Settings → Backups → Download backup** (with a password) saves a `.easyarr` file.
- [ ] **Settings → Account → Change password**: a wrong current password is refused. With the right
      one, Jellyfin and the request page take the new password and refuse the old one.
- [ ] **Settings → Search sites** lists the sites from Prowlarr. Remove one: it's gone from Prowlarr
      and Sonarr too.

## 4. Kill switch (leak test)

1. On the dashboard, open **VPN details** and note the public IP.
2. Change the VPN key to a wrong one and save (or turn off your VPN account in the provider's
   panel). Keep a download running while you do it.

- [ ] **VPN details** no longer shows the VPN as connected, within about a minute.
- [ ] Downloads stop (speed drops to 0). They don't continue over your home connection.
- [ ] Put the right key back: the VPN reconnects and the download continues by itself.

Optional, needs SSH: with the VPN off,
`docker exec w1kyu-easyarr_qbittorrent_1 curl -m 8 https://1.1.1.1` must **fail**.

## 5. Update from the previous version

Install the previous version first (uninstall, then install it from the store while it's still
the newest, or use the fast loop in [development.md](development.md#fast-loop-skip-the-5-minute-wait)).
Set it up, change something by hand (for example add a tag in Sonarr), then update.

- [ ] umbrelOS shows the update; **Update** finishes without an error.
- [ ] EasyArr opens on the dashboard, not the setup. The footer shows the new version.
- [ ] Your account, VPN and settings are still there. Your hand-made change is still there.
- [ ] Jellyfin still has your library and your watch progress.
- [ ] **Settings → Advanced → Run the setup again** finishes without problems and doesn't bring
      back what you deleted by hand (only **Repair connections** does that).

## 6. Uninstall, reinstall, restore

1. Right-click EasyArr → **Uninstall**. Then install it again.
2. On the first screen, press **Restore from a backup** and choose the file from step 3.

- [ ] EasyArr shows what's in the backup before it restores.
- [ ] After the restore: account, VPN, requests and Jellyfin library are back.
- [ ] The test item from step 3 still plays (the files in **Files → Home → EasyArr** were kept).
- [ ] The VPN connects again without typing the key again.

## 7. Help and diagnostics

- [ ] **Help** (top right): search finds "port forwarding"; the guides open with pictures.
- [ ] **Get help with AI** next to an error: the text to copy has no password, key or home IP.
- [ ] **Download diagnostics**: the zip opens; spot-check that no password or API key is in it.

## Done

If every box is ticked on at least one device, the release can be announced. Note the results
(version, device, date, problems) in `PROGRESS.md` under the session log.
