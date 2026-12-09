; =====================================================================================
;  TEKTON - Windows installer (Inno Setup 6.3 or newer)
;
;  Built by build_installer.bat:  Output\TEKTON_Setup_<version>.exe  - the one file to share.
;  - per-user install (no administrator password): %LOCALAPPDATA%\Programs\TEKTON
;  - branded loading splash + wizard images
;  - downloads Microsoft WebView2 Runtime only if this PC does not have it (internet needed then)
;  - Start Menu + optional desktop shortcut (same taskbar ID as the app), uninstaller
; =====================================================================================

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#define AppName      "TEKTON Print & Document Studio"
#define ShortName    "TEKTON"
#define AppExe       "TEKTON.exe"
#define ShortcutName "TEKTON Print and Document Studio"
#define TaskbarID    "Tekton.PrintStudio"
#define WebView2URL  "https://go.microsoft.com/fwlink/p/?LinkId=2124703"

[Setup]
AppId={{6E3B9C42-7A1D-4F58-B0C3-2D9E8A41F7B6}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#ShortName}
VersionInfoVersion={#AppVersion}
VersionInfoDescription={#AppName} Setup
DefaultDirName={localappdata}\Programs\{#ShortName}
DefaultGroupName={#ShortName}
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\..\Output
OutputBaseFilename=TEKTON_Setup_{#AppVersion}
SetupIconFile=..\..\assets\tekton.ico
UninstallDisplayIcon={app}\{#AppExe}
UninstallDisplayName={#AppName}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
WizardSizePercent=110
WizardImageFile=images\wizard_164.bmp,images\wizard_192.bmp,images\wizard_246.bmp,images\wizard_273.bmp,images\wizard_328.bmp,images\wizard_355.bmp,images\wizard_410.bmp
WizardSmallImageFile=images\small_55.bmp,images\small_64.bmp,images\small_69.bmp,images\small_83.bmp,images\small_92.bmp,images\small_110.bmp,images\small_119.bmp,images\small_138.bmp
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
WelcomeLabel1=Welcome to TEKTON
WelcomeLabel2=This will install [name/ver] on your computer.%n%nPrint many files at once with the right settings, edit PDFs and Word documents, combine files, and type Sinhala with Singlish.%n%nClick Next to continue.
FinishedHeadingLabel=TEKTON is ready
FinishedLabel=TEKTON has been installed on your computer. Open it from the desktop or the Start menu.

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "images\splash.bmp"; Flags: dontcopy
Source: "..\..\dist\TEKTON\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#ShortcutName}"; Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"; AppUserModelID: "{#TaskbarID}"; Comment: "{#AppName}"
Name: "{autodesktop}\{#ShortcutName}"; Filename: "{app}\{#AppExe}"; WorkingDir: "{app}"; AppUserModelID: "{#TaskbarID}"; Comment: "{#AppName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#AppExe}"; Description: "Launch TEKTON"; Flags: nowait postinstall skipifsilent

[Code]
var
  DownloadPage: TDownloadWizardPage;

{ ---------- what this PC already has ---------- }
function WebView2Version(): String;
var v: String;
begin
  Result := '';
  if RegQueryStringValue(HKLM, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v) and (v <> '') and (v <> '0.0.0.0') then Result := v
  else if RegQueryStringValue(HKLM, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v) and (v <> '') and (v <> '0.0.0.0') then Result := v
  else if RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v) and (v <> '') and (v <> '0.0.0.0') then Result := v;
end;

function WebView2Installed(): Boolean;
begin
  Result := WebView2Version() <> '';
end;

function WordInstalled(): Boolean;
begin
  Result := RegKeyExists(HKEY_CLASSES_ROOT, 'Word.Application');
end;

{ ---------- loading splash (shown before the wizard) ---------- }
procedure ShowSplash();
var
  Form: TSetupForm;
  Img: TBitmapImage;
  Bar: TNewProgressBar;
  Status, VerLabel: TNewStaticText;
  i: Integer;
begin
  ExtractTemporaryFile('splash.bmp');
#if Ver >= EncodeVer(6, 6, 0)
  Form := CreateCustomForm(560, 340, True, True);   { Inno Setup 6.6+: size given here, scaled automatically }
#else
  Form := CreateCustomForm;
  Form.ClientWidth := ScaleX(560);
  Form.ClientHeight := ScaleY(340);
#endif
  try
    Form.BorderStyle := bsNone;
    Form.Position := poScreenCenter;
    Form.Color := $00DCE9F1;                       { #F1E9DC, the TEKTON card colour }

    Img := TBitmapImage.Create(Form);
    Img.Parent := Form;
    Img.Left := 0;
    Img.Top := 0;
    Img.Width := Form.ClientWidth;
    Img.Height := Form.ClientHeight;
    Img.Stretch := True;
    Img.Bitmap.LoadFromFile(ExpandConstant('{tmp}\splash.bmp'));

    Bar := TNewProgressBar.Create(Form);
    Bar.Parent := Form;
    Bar.Left := ScaleX(28);
    Bar.Top := ScaleY(282);
    Bar.Width := ScaleX(504);
    Bar.Height := ScaleY(8);
    Bar.Min := 0;
    Bar.Max := 100;

    Status := TNewStaticText.Create(Form);
    Status.Parent := Form;
    Status.Left := ScaleX(28);
    Status.Top := ScaleY(300);
    Status.Color := $00DCE9F1;
    Status.Font.Color := $0058646B;
    Status.Caption := 'Preparing setup...';

    VerLabel := TNewStaticText.Create(Form);
    VerLabel.Parent := Form;
    VerLabel.Top := ScaleY(300);
    VerLabel.Color := $00DCE9F1;
    VerLabel.Font.Color := $0058646B;
    VerLabel.Caption := 'v{#AppVersion}';
    VerLabel.Left := ScaleX(532) - VerLabel.Width;

    Form.Show;
    for i := 0 to 50 do
    begin
      Bar.Position := i * 2;
      if i = 18 then Status.Caption := 'Checking this computer...';
      if i = 34 then
      begin
        if WebView2Installed() then Status.Caption := 'Microsoft WebView2 found'
        else Status.Caption := 'Microsoft WebView2 will be downloaded';
      end;
      if i = 46 then Status.Caption := 'Opening setup...';
      Form.Repaint;
      Sleep(55);
    end;
  finally
    Form.Free;
  end;
end;

function InitializeSetup(): Boolean;
begin
  if not WizardSilent() then ShowSplash();
  Result := True;
end;

{ ---------- WebView2 download (only when missing) ---------- }
function OnDownloadProgress(const Url, FileName: String; const Progress, ProgressMax: Int64): Boolean;
begin
  Result := True;
end;

procedure InitializeWizard();
begin
  DownloadPage := CreateDownloadPage('Downloading Microsoft WebView2',
    'TEKTON shows its screens with Microsoft WebView2. Downloading it from Microsoft...', @OnDownloadProgress);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  RC: Integer;
begin
  Result := True;
  if (CurPageID = wpReady) and (not WebView2Installed()) then
  begin
    DownloadPage.Clear;
    DownloadPage.Add('{#WebView2URL}', 'MicrosoftEdgeWebview2Setup.exe', '');
    DownloadPage.Show;
    try
      try
        DownloadPage.Download;
        DownloadPage.SetText('Installing Microsoft WebView2...', 'This takes about a minute.');
        Exec(ExpandConstant('{tmp}\MicrosoftEdgeWebview2Setup.exe'), '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, RC);
      except
        if not DownloadPage.AbortedByUser then
          SuppressibleMsgBox('Microsoft WebView2 could not be downloaded (no internet connection?).' + #13#10 + #13#10 +
            'TEKTON will be installed, but it needs WebView2 to open. Connect to the internet and run this setup again, ' +
            'or install "WebView2 Runtime" from Microsoft.', mbInformation, MB_OK, IDOK);
      end;
    finally
      DownloadPage.Hide;
    end;
  end;
end;

{ ---------- Ready page: say what will happen on this PC ---------- }
function UpdateReadyMemo(Space, NewLine, MemoUserInfoInfo, MemoDirInfo, MemoTypeInfo,
  MemoComponentsInfo, MemoGroupInfo, MemoTasksInfo: String): String;
begin
  Result := MemoDirInfo + NewLine + NewLine;
  if MemoTasksInfo <> '' then Result := Result + MemoTasksInfo + NewLine + NewLine;
  Result := Result + 'Microsoft WebView2:' + NewLine;
  if WebView2Installed() then Result := Result + Space + 'already on this computer (' + WebView2Version() + ')'
  else Result := Result + Space + 'will be downloaded from Microsoft and installed (internet needed)';
  Result := Result + NewLine + NewLine + 'Microsoft Word:' + NewLine;
  if WordInstalled() then Result := Result + Space + 'found - Word, Excel and PowerPoint printing and Export PDF are available'
  else Result := Result + Space + 'not found - TEKTON works, but printing Word / Excel / PowerPoint files, opening .doc files and Export PDF need Microsoft Office';
end;

{ ---------- uninstall: offer to remove settings too ---------- }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and DirExists(ExpandConstant('{userappdata}\Tekton')) then
    if SuppressibleMsgBox('Also remove TEKTON''s settings, logs and your saved document templates?',
      mbConfirmation, MB_YESNO, IDNO) = IDYES then
      DelTree(ExpandConstant('{userappdata}\Tekton'), True, True, True);
end;
