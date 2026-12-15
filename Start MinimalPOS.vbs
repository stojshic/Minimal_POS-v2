' Launches MinimalPOS (both API servers + a system tray icon) with pythonw.exe,
' which has no console subsystem at all - nothing is shown, not even a brief
' flash. Double-click this file to start the app. Works from wherever this
' file is placed (desktop shortcut, Startup folder, etc.) since it locates
' its own folder rather than using a hardcoded path.
Dim fso, shell, scriptDir
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = scriptDir
shell.Run """" & scriptDir & "\.venv\Scripts\pythonw.exe"" run_tray.py", 0, False
