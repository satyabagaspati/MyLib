' MyLib - Launch application silently in the background without a console window
Set fso = CreateObject("Scripting.FileSystemObject")
Set WshShell = CreateObject("WScript.Shell")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = fso.GetParentFolderName(scriptDir)
WshShell.Run "python app.py", 0, False
