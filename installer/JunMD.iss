#ifdef TestName
  #define Identity "JunMD." + TestName
  #define Target TestDir + "\app"
  #define DesktopFolder TestDir + "\desktop"
  #define MenuFolder TestDir + "\start"
  #define RegBase "Software\" + Identity
  #define Profile TestDir + "\data"
#else
  #define Identity "JunMD.Desktop.x64"
  #define Target "{localappdata}\Programs\JunMD"
  #define DesktopFolder "{userdesktop}"
  #define MenuFolder "{userprograms}"
  #define RegBase "Software"
  #define Profile "{localappdata}\JunMD"
#endif

[Setup]
AppId={#Identity}
AppName=JunMD
AppVersion={#Version}
AppPublisher={#Author}
VersionInfoCompany={#Author}
VersionInfoCopyright=© {#Author}
AppVerName=JunMD {#Version}
VersionInfoVersion={#Version}.0
VersionInfoProductName=JunMD
VersionInfoDescription=JunMD 安装程序
DefaultDirName={#Target}
UninstallDisplayName=JunMD
UninstallDisplayIcon={app}\JunMD.exe
SetupIconFile=..\.build\icon.ico
WizardSmallImageFile=..\.build\wizard.bmp
OutputBaseFilename=JunMD-Setup-{#Version}-x64
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
ChangesAssociations=yes
WizardStyle=modern
WizardSizePercent=100
DisableWelcomePage=yes
DisableDirPage=no
DirExistsWarning=no
AppendDefaultDirName=yes
DisableProgramGroupPage=yes
DisableFinishedPage=yes
DisableReadyPage=yes
AllowNoIcons=no
ShowLanguageDialog=no
ShowComponentSizes=no
AllowCancelDuringInstall=no
SetupMutex={#Identity}.Maintenance
CloseApplications=no
RestartApplications=no
Compression=lzma2/max
SolidCompression=yes
#ifdef TestName
AppMutex=Local\{#Identity}
#else
AppMutex=Local\JunMD.Desktop.Active
#endif

[Messages]
#include "zh.iss"

[LangOptions]
LanguageName=简体中文
LanguageID=$0804
DialogFontName=Microsoft YaHei UI
DialogFontSize=9

[Files]
Source: "..\.build\MicrosoftEdgeWebview2Setup.exe"; Flags: dontcopy
Source: "..\.build\app\*"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\.build\app\ui\*"; DestDir: "{app}\ui"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{#DesktopFolder}\JunMD"; Filename: "{app}\JunMD.exe"; WorkingDir: "{app}"; IconFilename: "{code:UserIcon}"
Name: "{#MenuFolder}\JunMD"; Filename: "{app}\JunMD.exe"; WorkingDir: "{app}"; IconFilename: "{code:UserIcon}"

[Registry]
#ifdef TestName
Root: HKCU; Subkey: "{#RegBase}"; Flags: uninsdeletekey
#endif
Root: HKCU; Subkey: "{#RegBase}\Classes\JunMD.Markdown"; ValueType: string; ValueData: "Markdown 文档"; Flags: uninsdeletekey
Root: HKCU; Subkey: "{#RegBase}\Classes\JunMD.Markdown\DefaultIcon"; ValueType: string; ValueData: "{app}\JunMD.exe,0"
Root: HKCU; Subkey: "{#RegBase}\Classes\JunMD.Markdown\shell\open\command"; ValueType: string; ValueData: """{app}\JunMD.exe"" ""%1"""
Root: HKCU; Subkey: "{#RegBase}\Classes\Applications\JunMD.exe"; ValueType: string; ValueName: "FriendlyAppName"; ValueData: "JunMD"; Flags: uninsdeletekey
Root: HKCU; Subkey: "{#RegBase}\Classes\Applications\JunMD.exe\shell\open\command"; ValueType: string; ValueData: """{app}\JunMD.exe"" ""%1"""
Root: HKCU; Subkey: "{#RegBase}\JunMD"; Flags: uninsdeletekeyifempty
Root: HKCU; Subkey: "{#RegBase}\JunMD\Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "JunMD"; Flags: uninsdeletekey
Root: HKCU; Subkey: "{#RegBase}\JunMD\Capabilities"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "阅读、编辑和整理本地 Markdown 文档"
Root: HKCU; Subkey: "{#RegBase}\JunMD\Capabilities"; ValueType: string; ValueName: "ApplicationIcon"; ValueData: "{app}\JunMD.exe,0"
Root: HKCU; Subkey: "{#RegBase}\RegisteredApplications"; ValueType: string; ValueName: "JunMD"; ValueData: "{#RegBase}\JunMD\Capabilities"; Flags: uninsdeletevalue
#define Ext "md"
#include "association.iss"
#define Ext "markdown"
#include "association.iss"
#define Ext "mdown"
#include "association.iss"
#define Ext "mkd"
#include "association.iss"
#define Ext "mdx"
#include "association.iss"
Root: HKCU; Subkey: "{#RegBase}\Classes\JunMD.PDF"; ValueType: string; ValueData: "PDF 文档"; Flags: uninsdeletekey
Root: HKCU; Subkey: "{#RegBase}\Classes\JunMD.PDF\DefaultIcon"; ValueType: string; ValueData: "{app}\JunMD.exe,0"
Root: HKCU; Subkey: "{#RegBase}\Classes\JunMD.PDF\shell\open\command"; ValueType: string; ValueData: """{app}\JunMD.exe"" ""%1"""
Root: HKCU; Subkey: "{#RegBase}\Classes\.pdf\OpenWithProgids"; ValueType: string; ValueName: "JunMD.PDF"; ValueData: ""; Flags: uninsdeletevalue uninsdeletekeyifempty
Root: HKCU; Subkey: "{#RegBase}\Classes\Applications\JunMD.exe\SupportedTypes"; ValueType: string; ValueName: ".pdf"; ValueData: ""
Root: HKCU; Subkey: "{#RegBase}\JunMD\Capabilities\FileAssociations"; ValueType: string; ValueName: ".pdf"; ValueData: "JunMD.PDF"
Root: HKCU; Subkey: "{#RegBase}\Classes\SystemFileAssociations\.pdf\shell\JunMD"; ValueType: string; ValueData: "使用 JunMD 打开"; Flags: uninsdeletekey
Root: HKCU; Subkey: "{#RegBase}\Classes\SystemFileAssociations\.pdf\shell\JunMD"; ValueType: string; ValueName: "Icon"; ValueData: "{app}\JunMD.exe,0"
Root: HKCU; Subkey: "{#RegBase}\Classes\SystemFileAssociations\.pdf\shell\JunMD\command"; ValueType: string; ValueData: """{app}\JunMD.exe"" ""%1"""
Root: HKCU; Subkey: "{#RegBase}\Classes\JunMD.HTML"; ValueType: string; ValueData: "HTML 网页文档"; Flags: uninsdeletekey
Root: HKCU; Subkey: "{#RegBase}\Classes\JunMD.HTML\DefaultIcon"; ValueType: string; ValueData: "{app}\JunMD.exe,0"
Root: HKCU; Subkey: "{#RegBase}\Classes\JunMD.HTML\shell\open\command"; ValueType: string; ValueData: """{app}\JunMD.exe"" ""%1"""
Root: HKCU; Subkey: "{#RegBase}\Classes\.html\OpenWithProgids"; ValueType: string; ValueName: "JunMD.HTML"; ValueData: ""; Flags: uninsdeletevalue uninsdeletekeyifempty
Root: HKCU; Subkey: "{#RegBase}\Classes\.htm\OpenWithProgids"; ValueType: string; ValueName: "JunMD.HTML"; ValueData: ""; Flags: uninsdeletevalue uninsdeletekeyifempty
Root: HKCU; Subkey: "{#RegBase}\Classes\Applications\JunMD.exe\SupportedTypes"; ValueType: string; ValueName: ".html"; ValueData: ""
Root: HKCU; Subkey: "{#RegBase}\Classes\Applications\JunMD.exe\SupportedTypes"; ValueType: string; ValueName: ".htm"; ValueData: ""
Root: HKCU; Subkey: "{#RegBase}\JunMD\Capabilities\FileAssociations"; ValueType: string; ValueName: ".html"; ValueData: "JunMD.HTML"
Root: HKCU; Subkey: "{#RegBase}\JunMD\Capabilities\FileAssociations"; ValueType: string; ValueName: ".htm"; ValueData: "JunMD.HTML"
Root: HKCU; Subkey: "{#RegBase}\Classes\SystemFileAssociations\.html\shell\JunMD"; ValueType: string; ValueData: "使用 JunMD 打开"; Flags: uninsdeletekey
Root: HKCU; Subkey: "{#RegBase}\Classes\SystemFileAssociations\.html\shell\JunMD"; ValueType: string; ValueName: "Icon"; ValueData: "{app}\JunMD.exe,0"
Root: HKCU; Subkey: "{#RegBase}\Classes\SystemFileAssociations\.html\shell\JunMD\command"; ValueType: string; ValueData: """{app}\JunMD.exe"" ""%1"""
Root: HKCU; Subkey: "{#RegBase}\Classes\SystemFileAssociations\.htm\shell\JunMD"; ValueType: string; ValueData: "使用 JunMD 打开"; Flags: uninsdeletekey
Root: HKCU; Subkey: "{#RegBase}\Classes\SystemFileAssociations\.htm\shell\JunMD"; ValueType: string; ValueName: "Icon"; ValueData: "{app}\JunMD.exe,0"
Root: HKCU; Subkey: "{#RegBase}\Classes\SystemFileAssociations\.htm\shell\JunMD\command"; ValueType: string; ValueData: """{app}\JunMD.exe"" ""%1"""

[Run]
#ifndef TestName
Filename: "{app}\JunMD.exe"; WorkingDir: "{app}"; Flags: nowait skipifsilent
Filename: "{app}\JunMD.exe"; WorkingDir: "{app}"; Flags: nowait; Check: Updating
Filename: "ms-settings:defaultapps?registeredAppUser=JunMD"; Flags: shellexec nowait skipifsilent; Check: WantsDefault
#else
Filename: "{app}\JunMD.exe"; WorkingDir: "{app}"; Flags: nowait runhidden; Check: Updating
#endif

[UninstallDelete]
Type: files; Name: "{app}\install-source.txt"

[Code]
function GetFileAttributes(Path: String): LongWord;
  external 'GetFileAttributesW@kernel32.dll stdcall';

function UserIcon(Param: String): String;
var
  Id: AnsiString;
  I: Integer;
begin
  Result := '';
  if not LoadStringFromFile(ExpandConstant('{#Profile}\app-icon.id'), Id) then exit;
  if Length(Id) <> 16 then exit;
  for I := 1 to Length(Id) do
    if Pos(Id[I], '0123456789ABCDEF') = 0 then exit;
  Result := ExpandConstant('{#Profile}\app-icon-') + String(Id) + '.ico';
  if not FileExists(Result) then Result := '';
end;

function OldInstanceRunning: Boolean;
var
  Key: String;
begin
  Key := Uppercase(Copy(GetSHA256OfString(UTF8Encode(ExpandConstant('{#Profile}'))), 1, 15));
  Result := CheckForMutexes('Local\JunMD_v1_' + Key);
end;

function CanProceed: Boolean;
begin
  Result := not OldInstanceRunning;
  if not Result then
    SuppressibleMsgBox('请先保存文档并退出正在运行的 JunMD，再继续操作。', mbInformation, MB_OK, IDOK);
end;

function Updating: Boolean;
begin
  Result := WizardSilent and (ExpandConstant('{param:JUNMDUPDATE|0}') = '1');
#ifdef TestName
  Result := Result and (CompareText(ExpandConstant('{%JUNMD_PROFILE|}'), ExpandConstant('{#Profile}')) = 0);
#endif
end;

function InitializeSetup: Boolean;
var
  WaitCount: Integer;
begin
  if Updating then
    for WaitCount := 1 to 150 do begin
      if not OldInstanceRunning then break;
      Sleep(100);
    end;
  Result := CanProceed;
end;

function InitializeUninstall: Boolean;
begin
  Result := CanProceed;
end;

var
  DefaultBox: TNewCheckBox;
  StandardPath: String;
  PreviousVersion: String;

function WantsDefault: Boolean;
begin
  Result := DefaultBox.Checked;
end;

procedure AddLine(Y: Integer; Text: String; Heading: Boolean);
var
  Tip: TNewStaticText;
begin
  Tip := TNewStaticText.Create(WizardForm);
  Tip.Parent := WizardForm.SelectDirPage;
  Tip.AutoSize := False;
  Tip.SetBounds(WizardForm.DirEdit.Left, ScaleY(Y), WizardForm.DiskSpaceLabel.Width, ScaleY(36));
  Tip.ShowAccelChar := False;
  Tip.WordWrap := True;
  Tip.Caption := Text;
  if Heading then begin
    Tip.Font.Style := [fsBold];
    Tip.Font.Color := $00605613;
  end else Tip.Font.Color := $005E5148;
end;

procedure DirectoryChanged(Sender: TObject);
begin
  if CompareText(WizardDirValue, StandardPath)=0 then
    WizardForm.NextButton.Caption := '快速安装'
  else WizardForm.NextButton.Caption := '安装';
end;

procedure InitializeWizard;
begin
  WizardForm.SelectDirBitmapImage.Visible := False;
  WizardForm.SelectDirLabel.Visible := False;
  WizardForm.SelectDirBrowseLabel.Visible := False;
  WizardForm.DiskSpaceLabel.Visible := False;
  StandardPath := WizardDirValue;
  WizardForm.DirEdit.Top := ScaleY(68);
  WizardForm.DirBrowseButton.Top := WizardForm.DirEdit.Top - ScaleY(1);
  WizardForm.DirEdit.OnChange := @DirectoryChanged;
  AddLine(3,'安装位置',True);
  AddLine(30,'直接快速安装，或点击「选择目录」更改位置。',False);
  AddLine(114,'安装选项',True);
  DefaultBox := TNewCheckBox.Create(WizardForm);
  DefaultBox.Parent := WizardForm.SelectDirPage;
  DefaultBox.SetBounds(WizardForm.DirEdit.Left, ScaleY(138), WizardForm.DiskSpaceLabel.Width, ScaleY(24));
  DefaultBox.Caption := '安装后设置 JunMD 为 .md 默认打开应用';
  AddLine(166,'勾选后将打开 Windows 设置，请在 .md 下选择 JunMD 并确认。',False);
  AddLine(214,'自动创建桌面和开始菜单快捷方式，保留现有文档库、笔记与偏好。',False);
end;

procedure CurPageChanged(Page: Integer);
begin
  if Page = wpSelectDir then DirectoryChanged(nil);
end;

function HasRuntime: Boolean;
var
  V, Client: String;
begin
  Client := 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';
  Result := RegQueryStringValue(HKLM32, Client, 'pv', V) and
    (StrToIntDef(Copy(V,1,Pos('.',V)-1),0) >= 120);
  if not Result then
    Result := RegQueryStringValue(HKCU, Client, 'pv', V) and
      (StrToIntDef(Copy(V,1,Pos('.',V)-1),0) >= 120);
end;

// An ordinary directory can contain a user's own 使用说明.md or other files
// with package names. Only the registered installation is safe to upgrade.
function CanUseDirectory: Boolean;
var
  Folder, Installed: String;
  Item: TFindRec;
begin
  Folder := AddBackslash(ExpandConstant('{app}'));
  Result := True;
  if not DirExists(Folder) then exit;
  if RegQueryStringValue(HKCU,
    'Software\Microsoft\Windows\CurrentVersion\Uninstall\{#Identity}_is1',
    'InstallLocation', Installed) and (CompareText(Folder, AddBackslash(Installed)) = 0) then exit;
  Result := False;
  if not FindFirst(Folder + '*', Item) then exit;
  try
    repeat
      // Uninstall retains Markdown originals. A reinstall can reuse this
      // directory if the only remaining entry is the untouched data folder.
      if (Item.Name <> '.') and (Item.Name <> '..') and
        not ((CompareText(Item.Name, 'UserData') = 0) and
          ((Item.Attributes and FILE_ATTRIBUTE_DIRECTORY) <> 0)) then exit;
    until not FindNext(Item);
    Result := True;
  finally
    FindClose(Item);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
  if not CanUseDirectory then begin
    Result := '此目录已有其他内容。为保护原文件，请返回选择空文件夹，或在路径末尾加上 \JunMD。';
    exit;
  end;
  // Before 1.7.8 there was no last-use record. Capture the registered
  // version before Inno replaces it, only for a previously used profile.
  PreviousVersion := '';
  if (FileExists(ExpandConstant('{#Profile}\workspace.json')) or
      FileExists(ExpandConstant('{#Profile}\window')) or DirExists(ExpandConstant('{#Profile}\WebView'))) and
      not FileExists(ExpandConstant('{#Profile}\used-versions')) then
    RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{#Identity}_is1',
      'DisplayVersion', PreviousVersion);
  if HasRuntime then exit;
  WizardForm.PreparingLabel.Caption := '正在联网安装 Microsoft Edge WebView2 运行时…';
  ExtractTemporaryFile('MicrosoftEdgeWebview2Setup.exe');
  if not Exec(ExpandConstant('{tmp}\MicrosoftEdgeWebview2Setup.exe'), '/silent /install',
    '', SW_HIDE, ewWaitUntilTerminated, Code) or not HasRuntime then
    Result := '未能安装 Microsoft Edge WebView2。请检查网络连接后重试，或安装微软 WebView2 运行时。';
end;

procedure CurStepChanged(Step: TSetupStep);
begin
  if (Step = ssPostInstall) and (PreviousVersion <> '') and
      not FileExists(ExpandConstant('{#Profile}\used-versions')) then
    SaveStringToFile(ExpandConstant('{#Profile}\used-versions'), UTF8Encode(PreviousVersion), False);
#ifdef TestName
  if (Step = ssPostInstall) and WantsDefault then
    Log('Default settings requested: ms-settings:defaultapps?registeredAppUser=JunMD');
#endif
  if (Step = ssPostInstall) and not Updating then
    SaveStringToFile(ExpandConstant('{app}\install-source.txt'), UTF8Encode(ExpandConstant('{src}')), False);
end;

procedure ClearProfile;
var
  Home: String;
begin
  Home := ExpandConstant('{#Profile}');
  if not DirExists(Home) then exit;
  if (GetFileAttributes(Home) and $400) <> 0 then exit;
  DeleteFile(Home + '\workspace.json');
  DeleteFile(Home + '\workspace.json.bak');
  DeleteFile(Home + '\workspace.json.tmp');
  DeleteFile(Home + '\window');
  DeleteFile(Home + '\used-versions');
  DeleteFile(Home + '\used-versions.tmp');
  DeleteFile(Home + '\tour-version');
  DeleteFile(Home + '\tour-version.tmp');
  if UserIcon('') <> '' then DeleteFile(UserIcon(''));
  DeleteFile(Home + '\app-icon.id');
  DeleteFile(Home + '\app-icon.id.tmp');
  DelTree(Home + '\workspace.json*.damaged-*', False, True, False);
  DelTree(Home + '\*.open', False, True, False);
  if ((GetFileAttributes(Home+'\Drafts') and $400) = 0) and
     ((GetFileAttributes(Home+'\Drafts\img') and $400) = 0) then begin
    DelTree(Home+'\Drafts\img\jun-*', False, True, False);
    RemoveDir(Home+'\Drafts\img');
    RemoveDir(Home+'\Drafts');
  end;
  if (GetFileAttributes(Home+'\Clipboard') and $400) = 0 then
    DelTree(Home+'\Clipboard', True, True, True);
  if (GetFileAttributes(Home+'\WebView') and $400) = 0 then
    DelTree(Home+'\WebView', True, True, True);
  RemoveDir(Home);
  if FileExists(Home + '\workspace.json') or DirExists(Home+'\WebView') then
    SuppressibleMsgBox('有数据仍在使用中。退出程序后，请检查 ' + Home, mbInformation, MB_OK, IDOK);
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
var
  Clear: Boolean;
begin
  if Step <> usPostUninstall then exit;
  Clear := False;
  if not UninstallSilent then
    Clear := SuppressibleMsgBox('是否清除本机 JunMD 个人数据？' + #13#10#13#10 +
      '选择「否」可保留文档库、批注、偏好和未保存的草稿，方便重装时恢复。' + #13#10 +
      '选择「是」会永久清除以上数据。已保存的 Markdown 原件及其随文图片均保留。',
      mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES;
#ifdef TestName
  if UninstallSilent then Clear := ExpandConstant('{param:ClearTestData|0}') = '1';
#endif
  if Clear then ClearProfile;
end;
