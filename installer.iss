; Inno Setup script for MinimalPOS.
; Install Inno Setup (https://jrsoftware.org/isinfo.php), open this file in its
; editor (or run `iscc installer.iss` from its command line), and compile -
; produces an Output\MinimalPOS-Setup.exe installer.
; Build the exe first (build_exe.bat) so dist\MinimalPOS exists.

#define MyAppName "MinimalPOS"
#define MyAppVersion "1.0"
#define MyAppExeName "MinimalPOS.exe"

[Setup]
AppName={#MyAppName}
AppVersion={#MyAppVersion}
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
OutputBaseFilename=MinimalPOS-Setup
Compression=lzma
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes

[Files]
Source: "dist\MinimalPOS\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent
