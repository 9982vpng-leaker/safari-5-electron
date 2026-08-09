!macro customInit
  ; Kill all Safari.exe processes before installation
  nsExec::ExecToLog 'taskkill /F /IM Safari.exe /T'
  Pop $0
  ; Continue installation regardless of result
  Sleep 500
!macroend

!macro customInstall
  ; Ensure clean installation
  Sleep 1000
!macroend

!macro customUnInstall
  ; Kill processes before uninstall
  nsExec::ExecToLog 'taskkill /F /IM Safari.exe /T'
  Pop $0
  Sleep 500
  ; Clean up application data
  RMDir /r "$APPDATA\safari-5-electron"
!macroend
