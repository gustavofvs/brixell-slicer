; Puts Brixell's own uninstaller (apps/setup) next to the app and makes Windows
; open it from Settings. It is here, and not only in the setup window, so people
; who got this version as an update have it too.
;
; The CI builds it first (see .github/workflows). Without it, as in a build on
; someone's own computer, the standard uninstaller stays.

!define BRIXELL_SETUP "${__FILEDIR__}\..\..\..\..\target\release\brixell-setup.exe"

!macro NSIS_HOOK_POSTINSTALL
  !if /FileExists "${BRIXELL_SETUP}"
    File "/oname=brixell-uninstall.exe" "${BRIXELL_SETUP}"
    WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" "$\"$INSTDIR\brixell-uninstall.exe$\""
    WriteRegStr SHCTX "${UNINSTKEY}" "QuietUninstallString" "$\"$INSTDIR\uninstall.exe$\" /S"
  !endif
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
  ${AndIf} ${FileExists} "$INSTDIR\brixell-uninstall.exe"
    ; Brixell no longer opens 3D files.
    ExecWait '"$INSTDIR\brixell-uninstall.exe" --forget-files'
  ${EndIf}
  Delete "$INSTDIR\brixell-uninstall.exe"
!macroend
