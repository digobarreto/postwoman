Option Explicit
Dim shell, fso, directory, entry, node, command, status, extraArg
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
directory = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = directory
extraArg = ""
If WScript.Arguments.Count > 0 Then
  If WScript.Arguments(0) = "--restart" Then extraArg = " --restart"
End If
node = ""
For Each entry In Split(shell.ExpandEnvironmentStrings("%PATH%"), ";")
  entry = Replace(Trim(entry), """", "")
  If entry <> "" Then
    If fso.FileExists(fso.BuildPath(entry, "node.exe")) Then
      node = fso.BuildPath(entry, "node.exe")
      Exit For
    End If
  End If
Next
If node = "" Then
  MsgBox "Node.js nao encontrado. Execute start.cmd para verificar a instalacao.", 16, "Postwoman"
  WScript.Quit 1
End If
If Not fso.FileExists(fso.BuildPath(directory, "background-start.cjs")) Or Not fso.FileExists(fso.BuildPath(directory, "dist-server\main.js")) Or Not fso.FileExists(fso.BuildPath(directory, "dist\index.html")) Then
  MsgBox "Postwoman ainda nao foi preparado. Execute start.cmd primeiro.", 16, "Postwoman"
  WScript.Quit 1
End If
command = """" & node & """ """ & fso.BuildPath(directory, "background-start.cjs") & """" & extraArg
On Error Resume Next
status = shell.Run(command, 0, False)
If Err.Number <> 0 Then
  MsgBox "Nao foi possivel iniciar o Postwoman: " & Err.Description, 16, "Postwoman"
  WScript.Quit 1
End If
On Error GoTo 0
