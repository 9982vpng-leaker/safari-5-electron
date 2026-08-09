!macro customInit
  ; Skip all checks
!macroend

!macro customInstall
  ; Create working shortcut with correct target
  CreateShortcut "$DESKTOP\Safari.lnk" "$INSTDIR\Safari.exe" "" "$INSTDIR\Safari.exe" 0
  CreateShortcut "$SMPROGRAMS\Safari.lnk" "$INSTDIR\Safari.exe" "" "$INSTDIR\Safari.exe" 0
!macroend

!macro customUnInstall
  Delete "$DESKTOP\Safari.lnk"
  Delete "$SMPROGRAMS\Safari.lnk"
  RMDir /r "$APPDATA\safari-5-electron"
!macroend
