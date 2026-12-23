---
title: Install the app
group: Start here
description: Download and open it on Mac, Windows or Linux, and get past the first-time warning.
---
Get the installer from the [download page](/en/download). It always has the latest version.

> The app itself is in Portuguese (Brazil) for now. These pages give each button's name in Portuguese with its meaning.

## Why there is a warning

Apple and Microsoft sell a certificate that says who made a program. Brixell does not have one yet, so your system says it does not know the developer. This happens only the first time. The code is open: anyone can [read it on GitHub](https://github.com/gustavofvs/brixell-slicer).

## Mac

Works on macOS 11 or newer, with Apple or Intel chips.

1. Open the `.dmg` file you downloaded.
2. Drag **Brixell Slicer** into the **Applications** folder.
3. Open the app. macOS says it cannot verify the developer. Click **OK**.
4. Go to **System Settings › Privacy & Security**, scroll to the message about Brixell and click **Open Anyway**.
5. Confirm with your password.

If you prefer Terminal, this does the same as steps 3 to 5:

```sh
xattr -dr com.apple.quarantine "/Applications/Brixell Slicer.app"
```

## Windows

Works on Windows 10 and 11.

1. Open the file that ends in `-setup.exe`.
2. If you see "Windows protected your PC", click **More info**, then **Run anyway**.
3. Follow the installer. It installs for your user only and does not ask for an administrator password.

## Linux

- **Debian and Ubuntu:** install the `.deb`.
- **Other distributions:** use the `.AppImage`. Make it executable and open it. There is nothing to install.

```sh
chmod +x Brixell*.AppImage
./Brixell*.AppImage
```

## Updates

Once installed, the app tells you when there is a new version. See [updates](/en/docs/updates).
