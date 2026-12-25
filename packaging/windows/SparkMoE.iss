; SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
; Required Notice: Copyright (c) 2026 SparkMoE contributors.

#define AppName "Spark Edge"
#ifndef AppVersion
#define AppVersion "0.5.1-alpha"
#endif
#ifndef SourceDir
#define SourceDir "..\..\artifacts\release\spark-edge-0.5.1-alpha-windows-x64-avx2"
#endif
#ifndef OutputDir
#define OutputDir "..\..\artifacts\release"
#endif
#ifndef Variant
#define Variant "avx2"
#endif

#define ToastClass "F1DE78E6-BA8A-4CDB-9E2A-9E14F8324E6E"

[Setup]
AppId={{CB3A5957-FB37-4D8D-ABB3-F3F61C6432F6}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=Spark Edge Project
AppComments=Run and manage local AI models
DefaultDirName={localappdata}\Programs\SparkMoE
DefaultGroupName=Spark Edge
PrivilegesRequired=lowest
UsePreviousGroup=no
UsePreviousTasks=no
OutputDir={#OutputDir}
OutputBaseFilename=spark-edge-{#AppVersion}-windows-x64-{#Variant}-setup
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayName={#AppName}
UninstallDisplayIcon={app}\SparkMoE.exe
SetupIconFile={#SourceDir}\assets\branding\spark-edge.ico
VersionInfoDescription=Spark Edge installer
VersionInfoProductName=Spark Edge
ChangesEnvironment=yes
ChangesAssociations=yes

[Languages]
Name: "hebrew"; MessagesFile: "compiler:Languages\Hebrew.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[InstallDelete]
; the licenses of the old llama.cpp UI, which is not in the program any more
Type: filesandordirs; Name: "{app}\licenses\chat-ui"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
#ifdef WebView2Bootstrapper
Source: "{#WebView2Bootstrapper}"; DestName: "MicrosoftEdgeWebview2Setup.exe"; Flags: dontcopy
#endif

[Icons]
; AppUserModelID is the name of the running program on the taskbar, so a pinned shortcut and the window share one button with one menu,
; and Windows shows its notices. No class has the CLSID. With it, Windows keeps a notice that the user missed in the notification center.
Name: "{group}\Spark Edge"; Filename: "{app}\SparkMoE.exe"; AppUserModelID: "SparkMoE.Desktop"; AppUserModelToastActivatorCLSID: "{#ToastClass}"
Name: "{userdesktop}\Spark Edge"; Filename: "{app}\SparkMoE.exe"; AppUserModelID: "SparkMoE.Desktop"; AppUserModelToastActivatorCLSID: "{#ToastClass}"; Tasks: desktopicon

[Registry]
; Model files. Another program that already opens .gguf files keeps them, and Spark Edge is in "Open with".
Root: HKCU; Subkey: "Software\Classes\SparkEdge.Model"; ValueType: string; ValueName: ""; ValueData: "{cm:ModelFile}"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\SparkEdge.Model\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\SparkMoE.exe,0"
Root: HKCU; Subkey: "Software\Classes\SparkEdge.Model\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\SparkMoE.exe"" --open ""%1"""
Root: HKCU; Subkey: "Software\Classes\.gguf"; ValueType: string; ValueName: ""; ValueData: "SparkEdge.Model"; Flags: uninsdeletekeyifempty; Check: NobodyOpensModels
Root: HKCU; Subkey: "Software\Classes\.gguf\OpenWithProgids"; ValueType: string; ValueName: "SparkEdge.Model"; ValueData: ""; Flags: uninsdeletevalue uninsdeletekeyifempty
; "Add to the Spark Edge library" in the menu of a model file, whatever program opens it.
Root: HKCU; Subkey: "Software\Classes\SystemFileAssociations\.gguf\shell\SparkEdge.Add"; ValueType: string; ValueName: ""; ValueData: "{cm:AddToLibrary}"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\SystemFileAssociations\.gguf\shell\SparkEdge.Add"; ValueType: string; ValueName: "Icon"; ValueData: "{app}\SparkMoE.exe,0"
Root: HKCU; Subkey: "Software\Classes\SystemFileAssociations\.gguf\shell\SparkEdge.Add\command"; ValueType: string; ValueName: ""; ValueData: """{app}\SparkMoE.exe"" --add ""%1"""
; spark-edge:// links only open a screen.
Root: HKCU; Subkey: "Software\Classes\spark-edge"; ValueType: string; ValueName: ""; ValueData: "URL:Spark Edge"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\spark-edge"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\spark-edge\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\SparkMoE.exe,0"
Root: HKCU; Subkey: "Software\Classes\spark-edge\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\SparkMoE.exe"" --link ""%1"""

[CustomMessages]
english.ModelFile=AI model (GGUF)
hebrew.ModelFile=מודל בינה מלאכותית (GGUF)
english.AddToLibrary=Add to the Spark Edge library
hebrew.AddToLibrary=הוספה לספריית Spark Edge

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"; Flags: unchecked
Name: "addtopath"; Description: "Add Spark Edge to the user PATH"; GroupDescription: "Command line:"; Flags: unchecked
#ifdef WebView2Bootstrapper
Name: "webview2"; Description: "Install Microsoft WebView2 Runtime for the desktop window (requires Internet)"; GroupDescription: "Optional: Spark Edge can also open in your default browser."; Flags: unchecked; Check: NeedsWebView2
#endif

[Code]
const
  RuntimeKey = 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  InstallerKey = 'Software\SparkMoE\Installer';

function HasRuntimeVersion(Root: Integer): Boolean;
var Version: string;
begin
  Result := RegQueryStringValue(Root, RuntimeKey, 'pv', Version) and
    (Version <> '') and (Version <> '0.0.0.0');
end;

function NeedsWebView2: Boolean;
begin
  Result := not (HasRuntimeVersion(HKCU) or HasRuntimeVersion(HKLM32));
end;

function NobodyOpensModels: Boolean;
var Owner: string;
begin
  Result := not RegQueryStringValue(HKCR, '.gguf', '', Owner) or (Owner = '') or (Owner = 'SparkEdge.Model');
end;

function NormalizePathSegment(Value: string): string;
begin
  Value := Trim(Value);
  if (Length(Value) >= 2) and (Value[1] = '"') and (Value[Length(Value)] = '"') then
    Value := Copy(Value, 2, Length(Value) - 2);
  while (Length(Value) > 3) and ((Value[Length(Value)] = '\') or (Value[Length(Value)] = '/')) do
    Delete(Value, Length(Value), 1);
  Result := Lowercase(Value);
end;

function TakePathSegment(var Remaining: string): string;
var Separator: Integer;
begin
  Separator := Pos(';', Remaining);
  if Separator = 0 then begin
    Result := Remaining;
    Remaining := '';
  end else begin
    Result := Copy(Remaining, 1, Separator - 1);
    Delete(Remaining, 1, Separator);
  end;
end;

function ContainsPathSegment(PathValue, AppPath: string): Boolean;
begin
  Result := False;
  AppPath := NormalizePathSegment(AppPath);
  while PathValue <> '' do begin
    if NormalizePathSegment(TakePathSegment(PathValue)) = AppPath then begin
      Result := True;
      Exit;
    end;
  end;
end;

function RemovePathSegment(PathValue, AppPath: string): string;
var Segment: string; First: Boolean;
begin
  Result := '';
  First := True;
  AppPath := NormalizePathSegment(AppPath);
  while PathValue <> '' do begin
    Segment := TakePathSegment(PathValue);
    if NormalizePathSegment(Segment) <> AppPath then begin
      if not First then Result := Result + ';';
      Result := Result + Segment;
      First := False;
    end;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var PathValue, AppPath: string;
#ifdef WebView2Bootstrapper
    ResultCode: Integer;
#endif
begin
  if CurStep <> ssPostInstall then Exit;
  if WizardIsTaskSelected('addtopath') then begin
    AppPath := ExpandConstant('{app}');
    RegQueryStringValue(HKCU, 'Environment', 'Path', PathValue);
    if not ContainsPathSegment(PathValue, AppPath) then begin
      if (PathValue <> '') and (PathValue[Length(PathValue)] <> ';') then PathValue := PathValue + ';';
      if RegWriteExpandStringValue(HKCU, 'Environment', 'Path', PathValue + AppPath) then
        RegWriteStringValue(HKCU, InstallerKey, 'AddedPath', AppPath);
    end;
  end;
#ifdef WebView2Bootstrapper
  if WizardIsTaskSelected('webview2') and NeedsWebView2 then begin
    ExtractTemporaryFile('MicrosoftEdgeWebview2Setup.exe');
    if not ExecAsOriginalUser(ExpandConstant('{tmp}\MicrosoftEdgeWebview2Setup.exe'), '/silent /install', '', SW_SHOWNORMAL, ewWaitUntilTerminated, ResultCode) or NeedsWebView2 then
      SuppressibleMsgBox('Microsoft WebView2 Runtime could not be installed. Spark Edge will open in your default browser. You can install the Runtime later from Microsoft.', mbInformation, MB_OK, IDOK);
  end;
#endif
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var PathValue, AppPath, AddedPath: string;
begin
  if CurUninstallStep = usUninstall then begin
    { Only the choice of this program goes. A user who chose another one keeps it. }
    if RegQueryStringValue(HKCU, 'Software\Classes\.gguf', '', PathValue) and (PathValue = 'SparkEdge.Model') then
      RegDeleteValue(HKCU, 'Software\Classes\.gguf', '');
    AppPath := ExpandConstant('{app}');
    if RegQueryStringValue(HKCU, InstallerKey, 'AddedPath', AddedPath) and
        (NormalizePathSegment(AddedPath) = NormalizePathSegment(AppPath)) then begin
      if RegQueryStringValue(HKCU, 'Environment', 'Path', PathValue) then
        RegWriteExpandStringValue(HKCU, 'Environment', 'Path', RemovePathSegment(PathValue, AppPath));
      RegDeleteValue(HKCU, InstallerKey, 'AddedPath');
    end;
  end;
end;
