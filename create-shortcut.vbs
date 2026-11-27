Option Explicit
Dim shell, fso, directory, desktopPath, shortcutPath, legacyShortcutPath, shortcut, target, runner, arguments
Dim existingTarget, existingArgs, isOurRunner, isChromePwa, legacy
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
directory = fso.GetParentFolderName(WScript.ScriptFullName)
desktopPath = shell.SpecialFolders("Desktop")
shortcutPath = fso.BuildPath(desktopPath, "Postwoman.lnk")
legacyShortcutPath = fso.BuildPath(desktopPath, "Postwoman - Iniciar.lnk")
target = fso.BuildPath(directory, "start-hidden.vbs")
runner = fso.BuildPath(shell.ExpandEnvironmentStrings("%SystemRoot%"), "System32\wscript.exe")
arguments = """" & target & """"

If fso.FileExists(shortcutPath) Then
  Set shortcut = shell.CreateShortcut(shortcutPath)
  existingTarget = LCase(shortcut.TargetPath)
  existingArgs = LCase(shortcut.Arguments)
  isOurRunner = (existingTarget = LCase(runner) And existingArgs = LCase(arguments))
  isChromePwa = ((Right(existingTarget, 17) = "\chrome_proxy.exe" Or Right(existingTarget, 11) = "\chrome.exe") And InStr(existingArgs, "--app-id=") > 0)
  If Not isOurRunner And Not isChromePwa Then
    MsgBox "O atalho Postwoman ja existe e nao foi alterado. Abra start-hidden.vbs nesta pasta.", 48, "Postwoman"
    WScript.Quit 0
  End If
End If

On Error Resume Next
Set shortcut = shell.CreateShortcut(shortcutPath)
shortcut.TargetPath = runner
shortcut.Arguments = arguments
shortcut.WorkingDirectory = directory
shortcut.Description = "Inicia o Postwoman em segundo plano"
shortcut.IconLocation = fso.BuildPath(directory, "public\icon.ico") & ",0"
shortcut.Save
If Err.Number <> 0 Then
  MsgBox "Nao foi possivel criar o atalho: " & Err.Description & ". Abra start-hidden.vbs nesta pasta.", 48, "Postwoman"
  WScript.Quit 1
End If
On Error GoTo 0

If fso.FileExists(legacyShortcutPath) Then
  On Error Resume Next
  Set legacy = shell.CreateShortcut(legacyShortcutPath)
  If Err.Number = 0 Then
    If LCase(legacy.TargetPath) = LCase(runner) And LCase(legacy.Arguments) = LCase(arguments) Then
      fso.DeleteFile legacyShortcutPath, True
    End If
  End If
  On Error GoTo 0
End If
