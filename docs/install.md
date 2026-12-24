# Install Brixell Slicer

Download the latest version from the [Releases page](https://github.com/gustavofvs/brixell-slicer/releases/latest).

Brixell Slicer is not signed with a paid Apple or Microsoft certificate yet, so your system shows a
warning the first time you open it. You only do this once: after that the app opens normally and
updates itself.

## macOS (11 Big Sur or newer, Apple Silicon or Intel)

1. Download the `.dmg` file.
2. Open it and drag **Brixell Slicer** into the **Applications** folder.
3. Open the app. macOS says it cannot verify the developer. Click **OK**.
4. Go to **System Settings › Privacy & Security**, scroll to the message about Brixell Slicer and
   click **Open Anyway**.
5. Confirm with your password. Done.

Or, instead of steps 3 to 5, run this in Terminal:

```sh
xattr -dr com.apple.quarantine "/Applications/Brixell Slicer.app"
```

## Windows 10 and 11

1. Download `Brixell-Slicer-Setup.exe`.
2. Open it. If you see "Windows protected your PC", click **More info › Run anyway**.
3. Click **Install**. Brixell opens by itself when it is ready.

It installs for your user only and does not ask for administrator rights. Under **Options** you can
leave out the desktop shortcut, keep 3D files with another program, not open the app at the end, or
pick another folder. If another program already opens your STL files, Windows keeps it that way:
right-click a file and use **Open with** to change it.

To remove it, use **Settings › Apps › Installed apps**. Your settings and library stay unless you
turn on **Also delete settings and library**.

## Linux (64-bit)

1. Download `Brixell-Slicer-Setup-Linux.run`.
2. Allow it to run: right-click it, open **Properties** and turn on **Executable as Program** (the
   name changes a little between systems). Or, in a terminal:

   ```sh
   chmod +x Brixell-Slicer-Setup-Linux.run && ./Brixell-Slicer-Setup-Linux.run
   ```
3. Click **Install**. It goes in your home folder, with no password.

To remove it, right-click Brixell Slicer in the applications menu and choose **Remove**, or run
`~/.local/share/brixell-slicer/uninstall`. The `.deb` and `.AppImage` files are still on the
Releases page if you prefer them.

## Install without a window

For scripts and for many computers at once, `--silent` installs with the usual choices:
`Brixell-Slicer-Setup.exe --silent` or `./Brixell-Slicer-Setup-Linux.run --silent`.

## Updates

When a new version is out, the app shows an **Update available** prompt with what changed. You can
install it now, the next time you open the app, or later.
