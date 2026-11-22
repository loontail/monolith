; Dardanus NSIS installer hooks (bundle.windows.nsis.installerHooks in
; tauri.bundle.conf.json).
;
; Why: Tauri's per-user NSIS template defaults $INSTDIR to $LOCALAPPDATA\${PRODUCTNAME},
; which for Dardanus is %LOCALAPPDATA%\Dardanus: the release data root (brief 6.4). The
; program files must not land in the data root, and Tauri has no config key for the
; install folder, so these hooks move that one folder to %LOCALAPPDATA%\Programs\Dardanus,
; the usual per-user program folder:
;   - MUI_CUSTOMFUNCTION_GUIINIT runs from .onGUIInit, after the template's .onInit set
;     the default (or restored a previous install location), so the directory page
;     shows the right folder.
;   - NSIS_HOOK_PREINSTALL runs at the start of Section Install, right after its
;     SetOutPath $INSTDIR. It covers silent installs (/S), where .onGUIInit does not
;     run, and a user who typed the data root on the directory page. The empty data
;     root folder that SetOutPath may have created is left alone: the app uses it.
; Any other folder (from the directory page or /D=) is kept as it is.
;
; The template includes this file at global scope near the top, after x64.nsh,
; WordFunc.nsh and StrFunc.nsh and before !define PRODUCTNAME, so the product name is
; spelled out here. Keep this file ASCII-only.

!include LogicLib.nsh

!define DARDANUS_DATA_ROOT "$LOCALAPPDATA\Dardanus"
!define DARDANUS_PROGRAM_DIR "$LOCALAPPDATA\Programs\Dardanus"

Function DardanusGuiInit
  ${If} $INSTDIR == "${DARDANUS_DATA_ROOT}"
  ${OrIf} $INSTDIR == "${DARDANUS_DATA_ROOT}\"
    StrCpy $INSTDIR "${DARDANUS_PROGRAM_DIR}"
  ${EndIf}
FunctionEnd
!define MUI_CUSTOMFUNCTION_GUIINIT DardanusGuiInit

!macro NSIS_HOOK_PREINSTALL
  ${If} $INSTDIR == "${DARDANUS_DATA_ROOT}"
  ${OrIf} $INSTDIR == "${DARDANUS_DATA_ROOT}\"
    StrCpy $INSTDIR "${DARDANUS_PROGRAM_DIR}"
    SetOutPath $INSTDIR
    DetailPrint "${DARDANUS_DATA_ROOT} holds the Dardanus data; installing to $INSTDIR instead."
  ${EndIf}
!macroend
