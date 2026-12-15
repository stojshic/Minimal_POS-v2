' Creates a real Windows shortcut (.lnk) on the Desktop that opens MinimalPOS
' in Chrome's "app" mode (no address bar or tabs) - the same kind of shortcut
' Chrome's own "... > More tools > Create shortcut > Open as window" menu
' makes, generated here instead, using the project's own icon. Run this once;
' after that, just use the MinimalPOS icon it leaves on your Desktop like any
' other app shortcut (move it to the taskbar/Start Menu if you like).
'
' MinimalPOS itself must already be running (the tray icon) for the shortcut
' to actually show anything when you open it.
Dim shell, fso, scriptDir, desktopPath, shortcut
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
desktopPath = shell.SpecialFolders("Desktop")

Set shortcut = shell.CreateShortcut(desktopPath & "\MinimalPOS.lnk")
shortcut.TargetPath = "chrome.exe"
shortcut.Arguments = "--app=""http://localhost:8001"""
shortcut.WorkingDirectory = scriptDir
shortcut.IconLocation = scriptDir & "\pos_gui\dist\favicon.ico"
shortcut.Description = "MinimalPOS"
shortcut.Save

MsgBox "Shortcut created on your Desktop: MinimalPOS." & vbCrLf & vbCrLf & "Make sure MinimalPOS is running (check the system tray) before opening it.", vbInformation, "MinimalPOS"
