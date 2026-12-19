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

1. Download the `-setup.exe` file.
2. Open it. If you see "Windows protected your PC", click **More info › Run anyway**.
3. Follow the installer. It installs for your user only and does not ask for administrator rights.

## Updates

When a new version is out, the app shows an **Update available** prompt with what changed. You can
install it now, the next time you open the app, or later.
