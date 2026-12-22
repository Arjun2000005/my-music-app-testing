; Best-effort single uninstall ping for OX Music Analytics (Windows NSIS only).
; - Runs ONLY during real uninstalls (never during auto-updates).
; - Leaves zero background processes behind.
; - Fails silently within 3s if offline, opted out, or blocked.

!macro _oxTrimCrLf _var
  ${Do}
    StrCpy $R9 ${_var} 1 -1
    ${If} $R9 == "$\r"
    ${OrIf} $R9 == "$\n"
      StrCpy ${_var} ${_var} -1
    ${Else}
      ${ExitDo}
    ${EndIf}
  ${Loop}
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    Push $0
    Push $1
    Push $2
    Push $3
    Push $4
    Push $R9

    StrCpy $4 "0"
    ${If} $installMode == "all"
      SetShellVarContext current
      StrCpy $4 "1"
    ${EndIf}

    StrCpy $3 "$APPDATA\Feishin\ox-uninstall.txt"
    ${If} ${FileExists} "$3"
      ClearErrors
      FileOpen $R9 "$3" r
      IfErrors _ox_skip_ping
      FileRead $R9 $0
      FileRead $R9 $1
      FileRead $R9 $2
      FileClose $R9

      !insertmacro _oxTrimCrLf $0
      !insertmacro _oxTrimCrLf $1
      !insertmacro _oxTrimCrLf $2

      ${If} $0 != ""
      ${AndIf} $1 != ""
      ${AndIf} $2 != ""
        StrCpy $R9 "$SYSDIR\curl.exe"
        ${IfNot} ${FileExists} "$R9"
          StrCpy $R9 "$WINDIR\Sysnative\curl.exe"
        ${EndIf}
        ${If} ${FileExists} "$R9"
          nsExec::Exec '"$R9" --max-time 3 --silent --fail -X POST -H "x-install-id: $1" -H "Authorization: Bearer $2" -H "content-type: application/json" -d "{}" "$0/v1/uninstall"'
          Pop $R9
        ${EndIf}
      ${EndIf}

      _ox_skip_ping:
      Delete "$3"
    ${EndIf}

    ${If} $4 == "1"
      SetShellVarContext all
    ${EndIf}

    Pop $R9
    Pop $4
    Pop $3
    Pop $2
    Pop $1
    Pop $0
  ${endif}
!macroend
