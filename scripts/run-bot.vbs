Option Explicit

Dim fileSystem, shell, scriptsDirectory, projectRoot, nodePath, entryPoint, command, exitCode

If WScript.Arguments.Count <> 1 Then
    WScript.Quit 2
End If

Set fileSystem = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptsDirectory = fileSystem.GetParentFolderName(WScript.ScriptFullName)
projectRoot = fileSystem.GetParentFolderName(scriptsDirectory)
nodePath = WScript.Arguments(0)
entryPoint = fileSystem.BuildPath(projectRoot, "dist\index.js")

If Not fileSystem.FileExists(nodePath) Or Not fileSystem.FileExists(entryPoint) Then
    WScript.Quit 2
End If

shell.CurrentDirectory = projectRoot
command = Chr(34) & nodePath & Chr(34) & " " & Chr(34) & entryPoint & Chr(34)
exitCode = shell.Run(command, 0, True)
WScript.Quit exitCode
