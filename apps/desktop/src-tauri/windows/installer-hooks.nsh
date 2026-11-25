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
; "Open when Windows starts" keeps two values in the registry (src/autostart.rs, ADR 0027): the
; Run entry, and Windows' own on/off mark for it. An uninstall takes both back; a newer version
; keeps both:
;   - NSIS_HOOK_POSTUNINSTALL deletes them at the end, when the uninstall can no longer be
;     cancelled (the template asks to close a running app after its PREUNINSTALL hook). Not while
;     updating, and not when the uninstaller runs in place ($EXEDIR is $INSTDIR; started by the
;     user it copies itself to the temporary folder first): then an installer runs it ("Uninstall
;     before installing", its preselected choice when a version is there), and what it installs
;     next keeps the mark.
;   - The template itself deletes the Run entry whenever it is not updating, also for such an
;     installer. So the installer reads the entry before its first page (MonolithGuiInit; a silent
;     install has no pages and uninstalls nothing), and NSIS_HOOK_POSTINSTALL writes it back for
;     the new executable when it was the old one's and is gone. Nothing is written that was not
;     there.
;
; The template includes this file at global scope near the top, after x64.nsh,
; WordFunc.nsh and StrFunc.nsh and before !define PRODUCTNAME, so the product name is
; spelled out here. Keep this file ASCII-only.

!include LogicLib.nsh

!define MONOLITH_DATA_ROOT "$LOCALAPPDATA\Monolith"
!define MONOLITH_PROGRAM_DIR "$LOCALAPPDATA\Programs\Monolith"
!define MONOLITH_RUN "Software\Microsoft\Windows\CurrentVersion\Run"
!define MONOLITH_RUN_MARK "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"

; The Run entry and the program folder as they were when the installer started.
Var MonolithOldRun
Var MonolithOldDir

Function MonolithGuiInit
  StrCpy $MonolithOldDir $INSTDIR
  ReadRegStr $MonolithOldRun HKCU "${MONOLITH_RUN}" "Monolith"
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

!macro NSIS_HOOK_POSTINSTALL
  ${If} $MonolithOldRun == '"$MonolithOldDir\${MAINBINARYNAME}.exe"'
    Push $0
    ReadRegStr $0 HKCU "${MONOLITH_RUN}" "Monolith"
    ${If} $0 == ""
      WriteRegStr HKCU "${MONOLITH_RUN}" "Monolith" '"$INSTDIR\${MAINBINARYNAME}.exe"'
    ${EndIf}
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
  ${AndIf} $EXEDIR != $INSTDIR
    DeleteRegValue HKCU "${MONOLITH_RUN}" "Monolith"
    DeleteRegValue HKCU "${MONOLITH_RUN_MARK}" "Monolith"
  ${EndIf}
!macroend
