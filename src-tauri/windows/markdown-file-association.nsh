; Tauri's generated file association points DefaultIcon at the application
; executable. Override only the Markdown document class after installation so
; Explorer uses the dedicated document artwork bundled with Zeditor.

; Zeditor.Script 是「只进打开方式」的分组：Tauri 生成的 APP_ASSOCIATE 会把
; Software\Classes\.ext 的默认值改成 Zeditor.Script，Windows 双击 .bat/.cmd/.ps1
; 时便不再交给原脚本宿主执行。安装后把默认值还原，只把 Zeditor 写入
; OpenWithProgids，保留右键「打开方式」里的 Zeditor。
!macro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION EXT DEFAULT_CLASS
  ReadRegStr $R0 SHCTX "Software\Classes\.${EXT}" "Zeditor.Script_backup"
  ${If} $R0 == ""
  ${OrIf} $R0 == "Zeditor.Script"
  ${OrIf} $R0 == "Zeditor.Code"
    StrCpy $R0 "${DEFAULT_CLASS}"
  ${EndIf}
  WriteRegStr SHCTX "Software\Classes\.${EXT}" "" "$R0"
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "Zeditor.Script" ""
  ; 卸载时 APP_UNASSOCIATE 会读「Zeditor.Script_backup」写回默认值。把被
  ; 旧版本污染过的备份值改写回刚还原的真实默认类，卸载才能恢复原状。
  WriteRegStr SHCTX "Software\Classes\.${EXT}" "Zeditor.Script_backup" "$R0"
!macroend

!macro ZEDITOR_FIX_SCRIPT_ASSOCIATIONS
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "bat" "batfile"
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "cmd" "cmdfile"
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "ps1" "Microsoft.PowerShellScript.1"
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "psm1" "Microsoft.PowerShellScript.1"
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "psd1" "Microsoft.PowerShellScript.1"
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "vbs" "VBSFile"
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "vbe" "VBEFile"
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "wsf" "WSFFile"
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "wsh" "WSHFile"
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "jse" "JSEFile"
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "sh" ""
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "bash" ""
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "zsh" ""
  !insertmacro ZEDITOR_RESTORE_SCRIPT_ASSOCIATION "fish" ""
  !insertmacro UPDATEFILEASSOC
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\Zeditor.Markdown\DefaultIcon" "" "$\"$INSTDIR\icons\markdown-file.ico$\",0"
  WriteRegStr SHCTX "Software\Classes\Zeditor.Text\DefaultIcon" "" "$\"$INSTDIR\icons\text-file.ico$\",0"
  WriteRegStr SHCTX "Software\Classes\Zeditor.Code\DefaultIcon" "" "$\"$INSTDIR\icons\code-file.ico$\",0"
  WriteRegStr SHCTX "Software\Classes\Zeditor.Script\DefaultIcon" "" "$\"$INSTDIR\icons\script-file.ico$\",0"
  WriteRegStr SHCTX "Software\Classes\Zeditor.Canvas\DefaultIcon" "" "$\"$INSTDIR\icons\canvas-file.ico$\",0"
  !insertmacro UPDATEFILEASSOC
  ; 必须在所有 APP_ASSOCIATE 之后执行：把脚本类扩展的默认打开方式还原。
  !insertmacro ZEDITOR_FIX_SCRIPT_ASSOCIATIONS
!macroend
