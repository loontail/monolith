; Monolith NSIS installer hooks (bundle.windows.nsis.installerHooks in
; tauri.bundle.conf.json).
;
; Why: Tauri's per-user NSIS template defaults $INSTDIR to $LOCALAPPDATA\${PRODUCTNAME},
; which for Monolith is %LOCALAPPDATA%\Monolith: the release data root (brief 6.4). The
; program files must not land in the data root, and Tauri has no config key for the
; install folder, so these hooks move that one folder to %LOCALAPPDATA%\Programs\Monolith,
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
; NSIS_HOOK_PREUNINSTALL takes back what "Open when Windows starts" left in the registry
; (src/autostart.rs, ADR 0027): the Run entry, and Windows' own on/off mark for it, which
; would otherwise switch a later installation off. Not while updating: the new version
; keeps both. (Tauri's template deletes the Run entry too; the mark is only ours.)
;
; The template includes this file at global scope near the top, after x64.nsh,
; WordFunc.nsh and StrFunc.nsh and before !define PRODUCTNAME, so the product name is
; spelled out here. Keep this file ASCII-only.

!include LogicLib.nsh

!define MONOLITH_DATA_ROOT "$LOCALAPPDATA\Monolith"
!define MONOLITH_PROGRAM_DIR "$LOCALAPPDATA\Programs\Monolith"

Function MonolithGuiInit
  ${If} $INSTDIR == "${MONOLITH_DATA_ROOT}"
  ${OrIf} $INSTDIR == "${MONOLITH_DATA_ROOT}\"
    StrCpy $INSTDIR "${MONOLITH_PROGRAM_DIR}"
  ${EndIf}
FunctionEnd
!define MUI_CUSTOMFUNCTION_GUIINIT MonolithGuiInit

!macro NSIS_HOOK_PREINSTALL
  ${If} $INSTDIR == "${MONOLITH_DATA_ROOT}"
  ${OrIf} $INSTDIR == "${MONOLITH_DATA_ROOT}\"
    StrCpy $INSTDIR "${MONOLITH_PROGRAM_DIR}"
    SetOutPath $INSTDIR
    DetailPrint "${MONOLITH_DATA_ROOT} holds the Monolith data; installing to $INSTDIR instead."
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Monolith"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Monolith"
  ${EndIf}
!macroend
