; Completely disable app running check
!macro customInit
  ; Skip all checks
!macroend

!macro customInstall  
  ; Installation steps
!macroend

!macro customUnInstall
  RMDir /r "$APPDATA\safari-5-electron"
!macroend
