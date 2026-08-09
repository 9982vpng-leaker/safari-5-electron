!macro customInit
  ; Skip running application check
  ; Allow installer to proceed even if app is running
!macroend

!macro customInstall
  ; Custom installation steps
!macroend

!macro customUnInstall
  ; Clean up application data
  RMDir /r "$APPDATA\safari-5-electron"
!macroend
