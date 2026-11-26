Option Explicit
Dim shell, fso, directory, shortcutPath, shortcut, target, runner, arguments
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
directory = fso.GetParentFolderName(WScript.ScriptFullName)
shortcutPath = fso.BuildPath(shell.SpecialFolders("Desktop"), "Postwoman - Iniciar.lnk")
target = fso.BuildPath(directory, "start-hidden.vbs")
runner = fso.BuildPath(shell.ExpandEnvironmentStrings("%SystemRoot%"), "System32\wscript.exe")
arguments = """" & target & """"
If fso.FileExists(shortcutPath) Then
  Set shortcut = shell.CreateShortcut(shortcutPath)
  If LCase(shortcut.TargetPath) <> LCase(runner) Or LCase(shortcut.Arguments) <> LCase(arguments) Then
    MsgBox "O atalho Postwoman - Iniciar ja existe e nao foi alterado. Abra start-hidden.vbs nesta pasta.", 48, "Postwoman"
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
