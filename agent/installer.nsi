; Revidim Sync — Windows installer (built on the Mac by `npm run agent:build`, with makensis)
Unicode true
!include "MUI2.nsh"
!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!define APP "Revidim Sync"
!define URL "http://127.0.0.1:4310"

Name "סנכרון רבידים"
OutFile "${OUTFILE}"
InstallDir "$PROGRAMFILES64\RevidimSync"
InstallDirRegKey HKLM "Software\RevidimSync" "InstallDir"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
BrandingText "Revidim Sync ${VERSION}"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} installer"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "katzavlab"

!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "התקנת סנכרון רבידים ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "התוכנה שולחת את נתוני רבידים מהמחשב הזה לאתר, מוצפנים, כל 5 דקות.$\r$\n$\r$\nהיא לא כותבת לרבידים: שינויים שנעשים באתר מופיעים שם כ$\"עדכונים לרבידים$\" להזנה ידנית.$\r$\n$\r$\nבסוף ההתקנה ייפתח דף הגדרה: בוחרים את תיקיית רבידים וטוענים את קובץ החיבור."
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "פתיחת דף ההגדרה והסטטוס"
!define MUI_FINISHPAGE_RUN_FUNCTION OpenStatus
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Hebrew"

Function OpenStatus
  Sleep 4000
  ExecShell "open" "${URL}"
FunctionEnd

Section "Install"
  ; stop a running copy before replacing files (upgrade)
  nsExec::Exec 'schtasks /End /TN "RevidimSync"'
  Sleep 1500
  SetOutPath "$INSTDIR"
  File /r "${APPDIR}\*.*"
  WriteRegStr HKLM "Software\RevidimSync" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "Software\RevidimSync" "Version" "${VERSION}"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\RevidimSync" "DisplayName" "${APP}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\RevidimSync" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\RevidimSync" "Publisher" "katzavlab"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\RevidimSync" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\RevidimSync" "NoModify" 1
  ; shortcuts to the local status page
  WriteINIStr "$INSTDIR\סנכרון רבידים.url" "InternetShortcut" "URL" "${URL}"
  CreateShortcut "$SMPROGRAMS\סנכרון רבידים.lnk" "$INSTDIR\סנכרון רבידים.url"
  CreateShortcut "$DESKTOP\סנכרון רבידים.lnk" "$INSTDIR\סנכרון רבידים.url"
  ; start with Windows, restart if it stops
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\install-task.ps1" -Dir "$INSTDIR"'
  Pop $0
  StrCmp $0 "0" +2
    MessageBox MB_ICONEXCLAMATION "רישום ההפעלה האוטומטית נכשל (קוד $0). פנו לתמיכה."
SectionEnd

Section "Uninstall"
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\install-task.ps1" -Dir "$INSTDIR" -Remove'
  Delete "$SMPROGRAMS\סנכרון רבידים.lnk"
  Delete "$DESKTOP\סנכרון רבידים.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\RevidimSync"
  DeleteRegKey HKLM "Software\RevidimSync"
SectionEnd
