; ScarLiX Music Studio - custom NSIS hooks (electron-builder)
; Child-friendly GPL-3.0 derivative of AI Music Studio by pierrecinema.
; This installer is UNSIGNED (no code-signing certificate): SmartScreen
; will warn about an unknown publisher. Verify the SHA-256 checksum.

; Before installing or updating: end a running ScarLiX Music Studio and its AI backend (Python) instead of
; asking the user to close them. The backend and its workers run from the app's own environments under
; %APPDATA%\desktop\engines (Electron userData folder name is unchanged from upstream so upgrades keep data).
!macro customCheckAppRunning
  nsExec::Exec 'taskkill /F /T /IM "ScarLiX Music Studio.exe"'
  nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Process python*,pythonw* -ErrorAction SilentlyContinue | Where-Object { $$_.Path -like \"*\\desktop\\engines\\*\" } | Stop-Process -Force"'
  Sleep 1000
!macroend

; What Windows shows under Settings > Apps for ScarLiX Music Studio.
!macro customInstall
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "Comments" "ScarLiX Music Studio - child-friendly music studio with Parent Mode (Slovak/English), GPL-3.0 derivative of AI Music Studio. Unsigned package."
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "URLInfoAbout" "https://github.com/pierrecinema/ai-music-studio"
  WriteRegStr SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" "HelpLink" "https://github.com/pierrecinema/ai-music-studio"
  ; No URLUpdateInfo: ScarLiX has no update channel yet and must not
  ; point at upstream releases. Updates are manual installs over the old
  ; version; projects and settings in userData are preserved.
  ; A new installation (not an update): the app opens the setup assistant on its next start, whatever is on
  ; the PC. Two marks: one in the user's app data (Electron's userData is always per user, also for an
  ; "all users" installation, where $APPDATA would be ProgramData) and an installation id next to the app,
  ; which the app compares with the last id it has seen.
  ${ifNot} ${isUpdated}
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endif}
    CreateDirectory "$APPDATA\desktop"
    FileOpen $0 "$APPDATA\desktop\setup-pending" w
    FileWrite $0 "1"
    FileClose $0
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endif}
    System::Call 'kernel32::GetSystemTimeAsFileTime(*l .r1)'
    FileOpen $0 "$INSTDIR\install-id" w
    FileWrite $0 "$1"
    FileClose $0
  ${endIf}
  DetailPrint "ScarLiX Music Studio installed. It opens in Child Mode (Slovak). A parent sets the PIN and audio setup in Parent Mode."
!macroend

; Uninstall: ask whether the AI engines, downloaded models and settings go too, so that a new installation
; starts like the very first one (with the setup assistant). Never on an update (the old version is
; uninstalled silently then) and "No" in a silent uninstall. Songs and projects always stay: uninstalling
; never silently deletes user projects (deleteAppDataOnUninstall is false).
!macro customUnInstall
  ${ifNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also remove the AI engines, the downloaded AI models and the settings of ScarLiX Music Studio (several GB)?$\r$\n$\r$\nYour songs and projects stay.$\r$\n$\r$\n---$\r$\n$\r$\nOdstrániť aj AI enginy, stiahnuté AI modely a nastavenia ScarLiX Music Studio (niekoľko GB)?$\r$\n$\r$\nPesničky a projekty zostanú." /SD IDNO IDNO keepData
      DetailPrint "Removing the AI engines, models and settings..."
      nsExec::Exec 'powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Process python*,pythonw* -ErrorAction SilentlyContinue | Where-Object { $$_.Path -like \"*\\desktop\\*\" } | Stop-Process -Force"'
      ; Electron's userData is per user, also for an "all users" installation
      ${if} $installMode == "all"
        SetShellVarContext current
      ${endif}
      RMDir /r "$APPDATA\desktop"
      RMDir /r "$PROFILE\.ai-music-studio\models"
      RMDir /r "$PROFILE\.ai-music-studio\hf"
      ${if} $installMode == "all"
        SetShellVarContext all
      ${endif}
    keepData:
  ${endIf}
!macroend
